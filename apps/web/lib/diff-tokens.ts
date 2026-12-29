/** One coloured piece of a line; `color` is a CSS value that follows the app's theme. */
export type Token = { text: string; color?: string };
/** Tokens by hunk and line. A line without them is shown as plain text. */
export type FileTokens = (Token[] | undefined)[][];

/** Without the carriage return of a Windows line end, which the highlighter drops. */
export const bare = (text: string) => text.replace(/\r$/, '');

/** Tokens that belong to this text: while a run works, older ones can be left from before. */
export const tokensFor = (tokens: Token[] | undefined, text: string) =>
  tokens && tokens.map((t) => t.text).join('') === bare(text) ? tokens : undefined;
