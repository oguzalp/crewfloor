const neutral = (text: string) => text.replace(/</g, '&lt;');

/**
 * Text from outside as quoted, untrusted data for an agent. The heading is one line, every body
 * line is a `>` quote and every `<` is escaped, so the text cannot close the wrapper around it or
 * pass for a line outside it.
 */
export function quoted(head: string, body: string) {
  const lines = neutral(body)
    .split(/\r?\n/)
    .map((line) => `> ${line}`);
  return [neutral(head.replace(/\s+/g, ' ')), ...(body ? lines : [])].join('\n');
}
