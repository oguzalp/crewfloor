import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cn } from './utils';

const FRONTMATTER = /^---\n[\s\S]*?\n---\n?/;

/**
 * Renders Markdown (GitHub flavour: tables, task lists, strikethrough) for
 * task briefs, instructions, prompts and agent replies (#189). Raw HTML in
 * the source is shown as text, never rendered, so pasted content cannot
 * inject markup. `frontmatter` drops a leading YAML block (skill files).
 */
export function Markdown({
  text,
  className,
  frontmatter,
}: {
  text: string;
  className?: string;
  frontmatter?: boolean;
}) {
  const source = frontmatter ? text.replace(FRONTMATTER, '') : text;
  return (
    <div className={cn('markdown', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
          // Never loaded: an image address in text from outside could carry data to its server.
          img: ({ src, alt }) =>
            typeof src === 'string' && src ? (
              <a href={src} target="_blank" rel="noreferrer">
                {alt || src}
              </a>
            ) : (
              <>{alt}</>
            ),
        }}
      >
        {source}
      </ReactMarkdown>
    </div>
  );
}
