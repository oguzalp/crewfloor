import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DELIVERABLE_MAX_BYTES,
  deliverableNameSchema,
  deliverablePreview,
  detectMime,
  transitionSchema,
} from '../packages/shared/src/index';
import { platformMcpServer } from '../apps/runner/src/config';
import { readDeliverable } from '../apps/runner/src/deliverable-file';
import { createPlatformServer } from '../apps/runner/src/platform-mcp';

const bytes = (text: string) => new TextEncoder().encode(text);

describe('#159 file type from the content', () => {
  it.each([
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a.txt', 'image/png', 'image'],
    [[0xff, 0xd8, 0xff, 0xe0], 'a.jpg', 'image/jpeg', 'image'],
    [[...bytes('GIF89a')], 'a.gif', 'image/gif', 'image'],
    [[...bytes('RIFF1234WEBPVP8 ')], 'a.webp', 'image/webp', 'image'],
    [[...bytes('%PDF-1.7')], 'a.md', 'application/pdf', null],
    [[...bytes('# Plan')], 'Plan.MD', 'text/markdown', 'markdown'],
    [[...bytes('a,b\nç,ş')], 'a.csv', 'text/plain', 'text'],
    [[0x50, 0x4b, 0x03, 0x04, 0x00], 'a.docx', 'application/octet-stream', null],
    [[0xff, 0xfe, 0x41], 'a.txt', 'application/octet-stream', null],
  ])('reads %#: %s as its real type', (content, name, mime, preview) => {
    expect(detectMime(Uint8Array.from(content as number[]), name)).toBe(mime);
    expect(deliverablePreview(mime)).toBe(preview);
  });

  it('never opens HTML or SVG, whatever they are called', () => {
    for (const [text, name] of [
      ['<script>alert(1)</script>', 'page.txt'],
      ['<!DOCTYPE html><p>x', 'notes.txt'],
      ['\ufeff <svg onload="alert(1)">', 'logo.txt'],
      ['plain words', 'page.html'],
      ['plain words', 'logo.svg'],
    ])
      expect(detectMime(bytes(text!), name!), name).toBe('application/octet-stream');
    // PNG bytes named .svg are still only an image; a real SVG is not an image type here.
    expect(deliverablePreview('image/svg+xml')).toBeNull();
  });
});

describe('#159 names and the workflow switch', () => {
  it('takes a file name, not a path or an environment file', () => {
    expect(deliverableNameSchema.parse(' Rapor – 2026.md ')).toBe('Rapor – 2026.md');
    for (const bad of ['', '.', '..', 'a/b.md', 'a\\b.md', 'a\nb', '.env', '.env.local'])
      expect(deliverableNameSchema.safeParse(bad).success, bad).toBe(false);
  });

  it('accepts deliverables next to the report lists', () => {
    const all = ['warnings', 'assumptions', 'questions', 'deliverables'];
    expect(transitionSchema.safeParse({ on_complete: { end: true }, review_if: all }).success).toBe(
      true,
    );
  });
});

describe('#159 add_deliverable on the runner', () => {
  let base: string, folder: string, key: string;
  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'crewfloor-deliverable-'));
    folder = path.join(base, 'project');
    fs.mkdirSync(path.join(folder, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(base, 'project-other'));
    fs.writeFileSync(path.join(folder, 'docs', 'report.md'), '# Report');
    fs.writeFileSync(path.join(folder, '.env.local'), 'KEY=1');
    fs.writeFileSync(path.join(folder, 'empty.md'), '');
    fs.writeFileSync(path.join(base, 'project-other', 'secret.txt'), 'outside');
    key = path.join(folder, 'runner-key');
    fs.writeFileSync(key, 'private');
    fs.symlinkSync(path.join(base, 'project-other', 'secret.txt'), path.join(folder, 'out.txt'));
    fs.symlinkSync(path.join(base, 'project-other'), path.join(folder, 'outdir'));
    fs.symlinkSync(path.join(folder, '.env.local'), path.join(folder, 'settings.txt'));
    fs.symlinkSync(path.join(folder, 'docs', 'report.md'), path.join(folder, 'latest.md'));
    fs.writeFileSync(path.join(folder, 'big.bin'), '');
    fs.truncateSync(path.join(folder, 'big.bin'), DELIVERABLE_MAX_BYTES + 1);
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
  const read = (args: object) => readDeliverable(args, { folder, privateFiles: [key] });

  it('reads a file in the folder, also through a link that stays inside', async () => {
    const { meta, bytes: sent } = await read({ path: 'docs/report.md', title: 'Q4 report' });
    expect(meta).toEqual({
      name: 'report.md',
      title: 'Q4 report',
      sha256: createHash('sha256').update('# Report').digest('hex'),
    });
    expect(new TextDecoder().decode(sent)).toBe('# Report');
    expect((await read({ path: path.join(folder, 'latest.md') })).meta.name).toBe('latest.md');
  });

  it.each([
    ['../project-other/secret.txt', /outside this run's folder/],
    ['out.txt', /outside this run's folder/],
    ['outdir/secret.txt', /outside this run's folder/],
    ['/etc/hosts', /outside this run's folder/],
    ['.env.local', /credentials/],
    ['settings.txt', /credentials/],
    ['runner-key', /credentials/],
    ['docs', /not a folder/],
    ['big.bin', /larger than 10 MB/],
    ['empty.md', /empty/],
    ['missing.md', /No file at missing\.md/],
  ])('refuses %s', async (given, message) => {
    await expect(read({ path: given })).rejects.toThrow(message);
  });

  it('takes text with a name from an agent without a folder, and no path', async () => {
    const { meta } = await readDeliverable({ name: 'post.md', content: 'Hello' }, {});
    expect(meta.name).toBe('post.md');
    await expect(readDeliverable({ path: 'docs/report.md' }, {})).rejects.toThrow(/no folder/);
    await expect(readDeliverable({ content: 'Hello' }, {})).rejects.toThrow(/a name/);
    await expect(readDeliverable({ name: 'a.md' }, {})).rejects.toThrow(/either path/);
    await expect(readDeliverable({ name: 'a/b.md', content: 'x' }, {})).rejects.toThrow(
      'Use a file name without a folder',
    );
  });

  it('gives the platform server the run folder, but not for an OpenRouter agent', () => {
    const run = { id: '1', platformToken: 't', path: folder };
    const env = (provider: string) => platformMcpServer({ ...run, provider } as never)!.env;
    expect(env('claude').CREWFLOOR_RUN_FOLDER).toBe(folder);
    expect(JSON.parse(env('claude').CREWFLOOR_PRIVATE_FILES!)).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/\.env$/),
        expect.stringMatching(/runner-key$/),
      ]),
    );
    expect(env('openrouter').CREWFLOOR_RUN_FOLDER).toBeUndefined();
  });

  it('posts the bytes with the run token and tells the agent the version', async () => {
    const sdk = createRequire(new URL('../apps/runner/package.json', import.meta.url));
    const { Client } = sdk('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = sdk('@modelcontextprotocol/sdk/inMemory.js');
    const seen: { url: string; init: RequestInit }[] = [];
    const request = (async (url: string, init: RequestInit) => {
      seen.push({ url, init });
      return new Response(JSON.stringify({ name: 'report.md', version: 2, unchanged: false }));
    }) as unknown as typeof fetch;
    const server = createPlatformServer(
      { api: 'http://api.test', runId: 'r1', runToken: 'tok', folder },
      { request },
    );
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const client = new Client({ name: 'test', version: '1' });
    await client.connect(b);
    const reply = await client.callTool({
      name: 'add_deliverable',
      arguments: { path: 'docs/report.md', title: 'Özet' },
    });
    expect(reply.content[0].text).toContain('Added report.md (version 2)');
    expect(seen[0]!.url).toBe('http://api.test/api/v1/runner/runs/r1/platform/add_deliverable');
    const headers = seen[0]!.init.headers as Record<string, string>;
    expect(headers['x-crewfloor-run-token']).toBe('tok');
    expect(JSON.parse(decodeURIComponent(headers['x-crewfloor-deliverable']!)).title).toBe('Özet');
    expect(new TextDecoder().decode(seen[0]!.init.body as Uint8Array)).toBe('# Report');
  });
});
