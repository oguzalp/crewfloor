type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Fields that hold the readable part of a tool's answer, in the runtimes' result shapes. */
const TEXT_KEYS = ['aggregatedOutput', 'stdout', 'stderr', 'output', 'content', 'text', 'message'];

/** Any tool input or result as text a person can read: lines and `name: value`, never JSON. */
export function plainText(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value))
    return value
      .map((x) => plainText(x, depth + 1))
      .filter(Boolean)
      .join('\n');
  const object = value as Json;
  if (object.type === 'image') return '[image]';
  const found = TEXT_KEYS.filter((k) => object[k]).map((k) => plainText(object[k], depth + 1));
  if (found.length) return found.join('\n');
  return Object.entries(object)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => {
      const text = plainText(v, depth + 1);
      return typeof v === 'object' && text.includes('\n')
        ? `${k}:\n${text.replace(/^/gm, '  ')}`
        : `${k}: ${text}`;
    })
    .join('\n');
}

/** An answer that arrives as a JSON string, as MCP tools send it, reads like the object it holds. */
export function plainJson(text: string) {
  if (!/^\s*[[{]/.test(text)) return text;
  try {
    return plainText(JSON.parse(text));
  } catch {
    return text;
  }
}
