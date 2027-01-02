import { createHash } from 'node:crypto';
import path from 'node:path';
import {
  detectMime,
  isInlineImage,
  redact,
  RUN_IMAGE_MAX_BYTES,
  type RunImageRef,
  type RunImageUpload,
} from '@crewfloor/shared';
import { readInside } from './deliverable-file.js';
import { PlatformError } from './platform-client.js';

type Data = Record<string, unknown>;
type Upload = (
  meta: RunImageUpload,
  bytes: Uint8Array<ArrayBuffer>,
) => Promise<Record<string, unknown>>;

type Caption = Pick<RunImageUpload, 'name' | 'page'>;

const MAX_DEPTH = 12;
const isObject = (x: unknown): x is Data => typeof x === 'object' && x !== null;
const str = (x: unknown) => (typeof x === 'string' && x ? x : undefined);

/** The base64 of a picture block, in the shapes of Claude, MCP (also Codex and ACP) and OpenAI. */
function pictureData(block: Data) {
  if (block.type === 'image') {
    const source = isObject(block.source) ? block.source : {};
    return str(block.data) ?? (source.type === 'base64' ? str(source.data) : undefined);
  }
  if (block.type !== 'inputImage' && block.type !== 'input_image') return undefined;
  return str(block.imageUrl ?? block.image_url)?.match(/^data:[^,]*;base64,(.+)$/s)?.[1];
}

/** `value` without its picture blocks, and what was found in it. */
function takeOut(value: unknown) {
  const pictures = new Set<string>();
  let page: string | undefined;
  let file: string | undefined;
  const walk = (x: unknown, depth: number): unknown => {
    if (typeof x === 'string') {
      page = x.match(/\bPage URL: (\S+)/)?.[1] ?? page;
      file = x.match(/\[Screenshot[^\]]*\]\(([^)]+)\)/)?.[1] ?? file;
    }
    if (!isObject(x) || depth > MAX_DEPTH) return x;
    const data = Array.isArray(x) ? undefined : pictureData(x);
    if (data) {
      pictures.add(data);
      return undefined;
    }
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1)).filter((y) => y !== undefined);
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, depth + 1)]));
  };
  return { rest: walk(value, 0) as Data, pictures: [...pictures], page, file };
}

/** A web address a caption may show: without a sign-in in it. */
function address(raw: string | undefined) {
  if (!raw || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol)) return undefined;
  url.username = url.password = '';
  return redact(url.href).slice(0, 500);
}

const refuse = (caption: Caption, problem: string): RunImageRef => ({ problem, ...caption });
const tooLarge = `it is larger than ${RUN_IMAGE_MAX_BYTES / 1024 / 1024} MB`;

const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

async function store(upload: Upload, toolCallId: string, caption: Caption, raw: Uint8Array) {
  if (raw.length > RUN_IMAGE_MAX_BYTES) return refuse(caption, tooLarge);
  const bytes = new Uint8Array(raw);
  if (!isInlineImage(detectMime(bytes, '')))
    return refuse(caption, 'it is not a PNG, JPEG, GIF or WebP');
  const sha256 = digest(bytes);
  // The API stores a picture of a call once, so trying again is safe.
  for (let attempt = 1; ; attempt++) {
    try {
      const { id } = await upload({ toolCallId, sha256, ...caption }, bytes);
      return { id: String(id), ...caption };
    } catch (e) {
      if (e instanceof PlatformError && e.status < 500)
        return refuse(caption, redact(e.message).slice(0, 300));
      if (attempt === 2) return refuse(caption, 'it could not be saved');
    }
  }
}

/**
 * #284: takes the pictures out of a run's tool results, so they neither push the text over an
 * event's size limit nor end up in it, and stores each one. A picture that cannot be stored is
 * named with the reason; it never fails the run. A screenshot that a browser tool saved as a file
 * instead of returning it (Playwright does so when the agent names it) is read from `folder`.
 * Agents often look at the screenshot they just saved: reading a file whose picture the run already
 * shows does not show it again.
 */
export function imageCollector(upload: Upload, folder?: string) {
  const names = new Map<string, string>();
  /** Open screenshot calls, with the file each was asked to write. */
  const shots = new Map<string, string | undefined>();
  /** The pictures the run shows already, by their bytes. */
  const shown = new Set<string>();
  let page: string | undefined;
  /** The started event of a call has its input; the finished one of some runtimes does not. */
  const remember = (id: string, data: Data) => {
    const input = data.input ?? data.arguments;
    if (!isObject(input)) return;
    const tool = `${data.name} ${data.tool} ${data.title}`;
    const file = str(input.filename) ?? str(input.file_path) ?? str(input.filePath);
    if (file) names.set(id, redact(path.basename(file)).slice(0, 200));
    if (/screenshot/i.test(tool)) shots.set(id, file ?? str(input.path));
    if (/browser|navigate|page/i.test(tool)) page = address(str(input.url)) ?? page;
  };
  const keep = async (id: string, caption: Caption, bytes: Uint8Array) => {
    const image = await store(upload, id, caption, bytes);
    if ('id' in image) shown.add(digest(bytes));
    return image;
  };
  return async (data: Data): Promise<{ data: Data; images: RunImageRef[] }> => {
    const id = (str(data.id) ?? 'tool').slice(0, 200);
    remember(id, data);
    if (data.phase !== 'completed') return { data, images: [] };
    const found = takeOut(data);
    page = address(found.page) ?? page;
    const name = names.get(id);
    names.delete(id);
    const caption = { ...(name ? { name } : {}), ...(page ? { page } : {}) };
    const images: RunImageRef[] = [];
    for (const picture of found.pictures) {
      // Checked before decoding too: base64 is a third larger than the bytes.
      if (picture.length * 0.75 > RUN_IMAGE_MAX_BYTES + 3) {
        images.push(refuse(caption, tooLarge));
        continue;
      }
      const bytes = Buffer.from(picture, 'base64');
      const reads = !!name && !shots.has(id);
      if (!reads || !shown.has(digest(bytes))) images.push(await keep(id, caption, bytes));
    }
    const file = shots.has(id) ? (found.file ?? shots.get(id)) : undefined;
    shots.delete(id);
    if (file && folder && !images.length && !data.isError) {
      const saved = await readInside(file, { folder }).catch(() => null);
      images.push(
        saved
          ? await keep(id, caption, saved)
          : refuse(caption, "its file could not be read from the run's folder"),
      );
    }
    return { data: found.pictures.length ? found.rest : data, images };
  };
}
