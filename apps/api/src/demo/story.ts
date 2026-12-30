/** The shape of a demo story and the helpers that write its changes (stories.ts). */
export interface DemoFile {
  path: string;
  /** First line of the change in the old file; 0 = the file is new. */
  line: number;
  /** Diff lines without the hunk header: each starts with a space, `+` or `-`. */
  lines: string[];
}
export interface DemoStory {
  /** The task's description. */
  brief: string;
  /** What the agent says first. */
  intro: string;
  /** What it looks for in the code. */
  search?: string;
  /** Files it only reads. */
  reads?: string[];
  /** What it says once it has read them. */
  found: string;
  files?: DemoFile[];
  /** The check it runs, and what that prints. */
  check?: { command: string; output: string };
  tests?: { suite: string; passed: number; coverage?: number };
  /** The final answer, in Markdown. */
  answer: string;
  /** A file handed over for review. */
  deliverable?: { name: string; title: string; content: string };
  /** Left on the task as a comment. */
  comment?: string;
  /** Suggested as a note for later tasks. */
  note?: string;
  /** In a workflow: what the first review sends back, and what the second round adds. */
  sentBack?: { problem: string; fixed: string; files: DemoFile[] };
  /** The plan of a run that only plans (#188). */
  plan?: string;
}
export type Stories = Record<string, DemoStory>;

const split = (text: string) =>
  text
    .replace(/^\n/, '')
    .replace(/\n\s*$/, '')
    .split('\n');
/** A change in an existing file. */
export const edit = (path: string, line: number, diff: string): DemoFile => ({
  path,
  line,
  lines: split(diff),
});
/** A new file. */
export const create = (path: string, text: string): DemoFile => ({
  path,
  line: 0,
  lines: split(text).map((l) => `+${l}`),
});
