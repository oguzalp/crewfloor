/**
 * Atlassian Document Format, both ways, for the subset Crewfloor writes and reads: paragraphs,
 * headings, bullet and ordered lists, code blocks, links, inline code and bold.
 */
export type AdfNode = {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: AdfNode[];
};

const INLINE =
  /`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*|(https?:\/\/[^\s)]+)/g;
const LIST_ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+(.*)$/;
const BLOCK_START = /^(?:```|#{1,6}\s)/;

/** Inline Markdown to ADF text nodes; empty text nodes are invalid ADF, so none are made. */
function inline(text: string): AdfNode[] {
  const out: AdfNode[] = [];
  const plain = (t: string) => t && out.push({ type: 'text', text: t });
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    plain(text.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[1]) out.push({ type: 'text', text: m[1], marks: [{ type: 'code' }] });
    else if (m[2]) out.push({ type: 'text', text: m[2], marks: [link(m[3])] });
    else if (m[4]) out.push({ type: 'text', text: m[4], marks: [{ type: 'strong' }] });
    else out.push({ type: 'text', text: m[5], marks: [link(m[5])] });
  }
  plain(text.slice(last));
  return out;
}
const link = (href: string) => ({ type: 'link', attrs: { href } });
const paragraph = (text: string): AdfNode => ({ type: 'paragraph', content: inline(text) });

/** Markdown (a run summary) to an ADF document for a Jira comment. */
export function markdownToAdf(markdown: string): AdfNode & { version: 1 } {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const content: AdfNode[] = [];
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const fence = /^```(\S*)/.exec(line);
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const item = LIST_ITEM.exec(line);
    if (fence) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      const text = code.join('\n');
      content.push({
        type: 'codeBlock',
        attrs: fence[1] ? { language: fence[1] } : {},
        content: text ? [{ type: 'text', text }] : [],
      });
    } else if (heading) {
      content.push({
        type: 'heading',
        attrs: { level: heading[1].length },
        content: inline(heading[2]),
      });
      i++;
    } else if (item) {
      const ordered = item[1] !== undefined;
      const items: AdfNode[] = [];
      let m: RegExpExecArray | null = item;
      while (m && (m[1] !== undefined) === ordered) {
        items.push({ type: 'listItem', content: [paragraph(m[2])] });
        m = LIST_ITEM.exec(lines[++i] ?? '');
      }
      content.push({ type: ordered ? 'orderedList' : 'bulletList', content: items });
    } else if (!line.trim()) i++;
    else {
      const text: string[] = [];
      for (; i < lines.length && lines[i].trim(); i++) {
        if (text.length && (BLOCK_START.test(lines[i]) || LIST_ITEM.test(lines[i]))) break;
        text.push(lines[i]);
      }
      const nodes = text.flatMap((t, n) => [...(n ? [{ type: 'hardBreak' }] : []), ...inline(t)]);
      content.push({ type: 'paragraph', content: nodes });
    }
  }
  return { version: 1, type: 'doc', content };
}

/** ADF (an issue description) to Markdown-ish text; unknown nodes keep their text. */
export function adfToText(node: AdfNode): string {
  if (node.type === 'text') {
    const href = node.marks?.find((m) => m.type === 'link')?.attrs?.href;
    return typeof href === 'string' && href !== node.text
      ? `[${node.text}](${href})`
      : (node.text ?? '');
  }
  if (node.type === 'hardBreak') return '\n';
  const attr = (k: string) => {
    const value = node.attrs?.[k];
    return typeof value === 'string' ? value : '';
  };
  if (node.type === 'mention' || node.type === 'emoji') return attr('text');
  if (node.type === 'inlineCard') return attr('url');
  const children = node.content ?? [];
  const inner = children.map(adfToText);
  // Block children each take their own line; inline children run together.
  const blocks = children.some((c) => c.content !== undefined || c.type === 'rule');
  const text = inner.join(blocks ? '\n' : '');
  if (node.type === 'heading') return `${'#'.repeat(Number(node.attrs?.level) || 1)} ${text}`;
  if (node.type === 'listItem') return `- ${text}`;
  if (node.type === 'codeBlock') return '```' + attr('language') + '\n' + text + '\n```';
  if (node.type === 'rule') return '---';
  return text;
}
