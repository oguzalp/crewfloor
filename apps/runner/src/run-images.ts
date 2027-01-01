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
import { PlatformError } from './platform-client.js';

type Data = Record<string, unknown>;
type Upload = (
  meta: RunImageUpload,
  bytes: Uint8Array<ArrayBuffer>,
) => Promise<Record<string, unknown>>;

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
  const walk = (x: unknown, depth: number): unknown => {
    if (typeof x === 'string') page = x.match(/\bPage URL: (\S+)/)?.[1] ?? page;
    if (!isObject(x) || depth > MAX_DEPTH) return x;
    const data = Array.isArray(x) ? undefined : pictureData(x);
    if (data) {
      pictures.add(data);
      return undefined;
    }
    if (Array.isArray(x)) return x.map((y) => walk(y, depth + 1)).filter((y) => y !== undefined);
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, depth + 1)]));
  };
  return { rest: walk(value, 0) as Data, pictures: [...pictures], page };
}

/** A web address a caption may show: without a sign-in in it. */
function address(raw: string | undefined) {
  if (!raw || !URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  if (!/^https?:$/.test(url.protocol)) return undefined;
  url.username = url.password = '';
  return redact(url.href).slice(0, 500);
}

async function store(upload: Upload, meta: Omit<RunImageUpload, 'sha256'>, data: string) {
  const { toolCallId: _, ...caption } = meta;
  const refuse = (problem: string): RunImageRef => ({ problem, ...caption });
  // Checked before decoding: base64 is a third larger than the bytes.
  if (data.length * 0.75 > RUN_IMAGE_MAX_BYTES + 3)
    return refuse(`it is larger than ${RUN_IMAGE_MAX_BYTES / 1024 / 1024} MB`);
  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  if (!isInlineImage(detectMime(bytes, ''))) return refuse('it is not a PNG, JPEG, GIF or WebP');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  // The API stores a picture of a call once, so trying again is safe.
  for (let attempt = 1; ; attempt++) {
    try {
      const { id } = await upload({ ...meta, sha256 }, bytes);
      return { id: String(id), ...caption };
    } catch (e) {
      if (e instanceof PlatformError && e.status < 500)
        return refuse(redact(e.message).slice(0, 300));
      if (attempt === 2) return refuse('it could not be saved');
    }
  }
}

/**
 * #284: takes the pictures out of a run's tool results, so they neither push the text over an
 * event's size limit nor end up in it, and stores each one. A picture that cannot be stored is
 * named with the reason; it never fails the run.
 */
export function imageCollector(upload: Upload) {
  const names = new Map<string, string>();
  let page: string | undefined;
  /** The started event of a call has its input; the finished one of some runtimes does not. */
  const remember = (id: string, data: Data) => {
    const input = data.input ?? data.arguments;
    if (!isObject(input)) return;
    const file = str(input.filename) ?? str(input.file_path) ?? str(input.filePath);
    if (file) names.set(id, redact(path.basename(file)).slice(0, 200));
    if (/browser|navigate|page/i.test(`${data.name} ${data.tool} ${data.title}`))
      page = address(str(input.url)) ?? page;
  };
  return async (data: Data): Promise<{ data: Data; images: RunImageRef[] }> => {
    const id = (str(data.id) ?? 'tool').slice(0, 200);
    remember(id, data);
    if (data.phase !== 'completed') return { data, images: [] };
    const found = takeOut(data);
    page = address(found.page) ?? page;
    const name = names.get(id);
    names.delete(id);
    const images: RunImageRef[] = [];
    for (const picture of found.pictures) {
      const caption = { ...(name ? { name } : {}), ...(page ? { page } : {}) };
      images.push(await store(upload, { toolCallId: id, ...caption }, picture));
    }
    return { data: found.pictures.length ? found.rest : data, images };
  };
}
