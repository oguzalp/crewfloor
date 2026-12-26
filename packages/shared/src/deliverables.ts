import { z } from 'zod';

/** #159: files an agent hands over with `add_deliverable`, shared by the API, runner and web app. */
export const DELIVERABLE_MAX_BYTES = 10 * 1024 * 1024;
/** New versions one run may add; the same content again adds none. */
export const MAX_DELIVERABLES_PER_RUN = 20;
/** Carries the upload's metadata as `encodeURIComponent(JSON)`; the body is the file itself. */
export const DELIVERABLE_HEADER = 'x-crewfloor-deliverable';

export const deliverableStateSchema = z.enum(['waiting', 'approved', 'changes_requested']);
export type DeliverableState = z.infer<typeof deliverableStateSchema>;

/** `.env`, `.env.local`, …: never handed over, whatever is in them. */
export const isEnvFile = (name: string) => /^\.env/i.test(name);

export const deliverableNameSchema = z
  .string()
  .trim()
  .min(1, 'Name the file')
  .max(200, 'The file name is too long (200 characters)')
  // eslint-disable-next-line no-control-regex -- control characters are what this refuses
  .refine((n) => !/[/\\\u0000-\u001f\u007f]/.test(n), 'Use a file name without a folder')
  .refine((n) => n !== '.' && n !== '..', 'Use a file name')
  .refine((n) => !isEnvFile(n), 'Environment files (.env) cannot be a deliverable');

export const deliverableUploadSchema = z
  .object({
    name: deliverableNameSchema,
    title: z.string().trim().min(1).max(200).optional(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type DeliverableUpload = z.infer<typeof deliverableUploadSchema>;

export const deliverableDecisionSchema = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve') }).strict(),
  z
    .object({
      decision: z.literal('request_changes'),
      note: z.string().trim().min(1, 'Say what to change').max(10000),
    })
    .strict(),
]);

export type Deliverable = {
  id: string;
  taskId: string | null;
  runId: string;
  name: string;
  version: number;
  title: string | null;
  mime: string;
  size: number;
  /** #188: made by a run that only plans; approving it starts the work. */
  plan: boolean;
  state: DeliverableState;
  note: string | null;
  agentName: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  createdAt: string;
  /** False once a newer version exists; only the newest one is decided. */
  latest: boolean;
};

/** Where a "Request changes" note went: the agent's session, the task's comments, or only here. */
export type ChangesSentTo = 'run' | 'comment' | 'none';

const starts = (b: Uint8Array, bytes: number[], at = 0) => bytes.every((x, i) => b[at + i] === x);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

function utf8(bytes: Uint8Array) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.includes('\0') ? null : text;
  } catch {
    return null;
  }
}

// Text a browser could run or render as a page; it is only ever downloaded.
const markupName = /\.(x?html?|svgz?|xml|xsl|mht(ml)?)$/i;
const markupText = /^\s*(<\?xml|<!doctype|<!--|<(html|svg|head|body|script|iframe)[\s>/])/i;

/** The type from the bytes (and, for text only, the extension); never from the agent's claim. */
export function detectMime(bytes: Uint8Array, name: string) {
  if (starts(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (starts(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (starts(bytes, ascii('GIF87a')) || starts(bytes, ascii('GIF89a'))) return 'image/gif';
  if (starts(bytes, ascii('RIFF')) && starts(bytes, ascii('WEBP'), 8)) return 'image/webp';
  if (starts(bytes, ascii('%PDF-'))) return 'application/pdf';
  const text = utf8(bytes);
  if (text === null || markupName.test(name)) return 'application/octet-stream';
  if (/\.(md|markdown)$/i.test(name)) return 'text/markdown';
  return markupText.test(text) ? 'application/octet-stream' : 'text/plain';
}

const inlineImages = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** The types served inline; everything else is an attachment. */
export const isInlineImage = (mime: string) => inlineImages.includes(mime);
/** How the app opens a file; null = download only. */
export const deliverablePreview = (mime: string) =>
  isInlineImage(mime)
    ? 'image'
    : mime === 'text/markdown'
      ? 'markdown'
      : mime === 'text/plain'
        ? 'text'
        : null;
