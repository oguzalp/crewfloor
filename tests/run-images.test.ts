import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { PlatformError } from '../apps/runner/src/platform-client';
import { imageCollector } from '../apps/runner/src/run-images';
import { conversationItems } from '../apps/web/components/runs/conversation-model';
import { groupLabel } from '../apps/web/components/runs/tool-labels';
import { RUN_IMAGE_MAX_BYTES } from '../packages/shared/src/index';

const ID = '11111111-1111-4111-8111-111111111111';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const base64 = PNG.toString('base64');
const start = (
  upload = vi.fn(async (..._: unknown[]) => ({ id: ID }) as Record<string, unknown>),
) => ({
  upload,
  collect: imageCollector(upload),
});
const claudeImage = {
  type: 'image',
  source: { type: 'base64', media_type: 'image/png', data: base64 },
};

describe('pictures in tool results (#284)', () => {
  it("takes a Claude result's picture out and keeps its text", async () => {
    const { upload, collect } = start();
    const input = { filename: 'shots/form empty.png' };
    const started = {
      id: 't1',
      phase: 'started',
      name: 'mcp__playwright__browser_take_screenshot',
      input,
    };
    expect(await collect(started)).toEqual({ data: started, images: [] });
    const text = { type: 'text', text: 'Took it\n- Page URL: http://u:p@localhost:3000/signup' };
    const { data, images } = await collect({
      id: 't1',
      phase: 'completed',
      result: [text, claudeImage],
    });
    expect(data).toEqual({ id: 't1', phase: 'completed', result: [text] });
    const page = 'http://localhost:3000/signup';
    expect(images).toEqual([{ id: ID, name: 'form empty.png', page }]);
    const [meta, bytes] = upload.mock.calls[0]!;
    expect(meta).toMatchObject({ toolCallId: 't1', name: 'form empty.png', page });
    expect(Buffer.from(bytes as Uint8Array)).toEqual(PNG);
  });

  it('reads the picture blocks of Codex and ACP results', async () => {
    const { upload, collect } = start();
    await collect({
      id: 'n',
      phase: 'completed',
      type: 'mcpToolCall',
      tool: 'browser_navigate',
      arguments: { url: 'http://localhost:3000/' },
      result: { content: [] },
    });
    const mcp = { type: 'image', data: base64, mimeType: 'image/png' };
    const shot = await collect({
      id: 'c',
      phase: 'completed',
      type: 'mcpToolCall',
      result: { content: [{ type: 'text', text: 'ok' }, mcp], structuredContent: null },
    });
    expect(shot.data.result).toEqual({
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: null,
    });
    expect(shot.images).toEqual([{ id: ID, page: 'http://localhost:3000/' }]);
    const acp = await collect({
      id: 'a',
      phase: 'completed',
      content: [{ type: 'content', content: mcp }],
      rawOutput: { images: [mcp] },
    });
    expect(acp.images).toHaveLength(1);
    const url = { type: 'inputImage', imageUrl: `data:image/png;base64,${base64}` };
    expect(
      (await collect({ id: 'd', phase: 'completed', contentItems: [url] })).images,
    ).toHaveLength(1);
    expect(upload).toHaveBeenCalledTimes(3);
  });

  it('reads a screenshot that the tool saved in the folder of the run, and nothing else', async () => {
    const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'run-images-'));
    try {
      await fs.writeFile(path.join(folder, 'form.png'), PNG);
      await fs.writeFile(path.join(folder, 'notes.png'), 'a secret');
      const upload = vi.fn(async () => ({ id: ID }));
      const collect = imageCollector(upload, folder);
      const take = async (name: string, filename: string, more: object = {}) => {
        await collect({ id: 's', phase: 'started', name, input: { filename } });
        const text = `- [Screenshot of viewport](./${filename})`;
        return (await collect({ id: 's', phase: 'completed', result: text, ...more })).images;
      };
      const tool = 'mcp__playwright__browser_take_screenshot';
      expect(await take(tool, 'form.png')).toEqual([{ id: ID, name: 'form.png' }]);
      expect(await take(tool, 'notes.png')).toMatchObject([
        { problem: 'it is not a PNG, JPEG, GIF or WebP' },
      ]);
      for (const outside of ['../../etc/passwd', 'missing.png'])
        expect(await take(tool, outside)).toMatchObject([
          { problem: "its file could not be read from the run's folder" },
        ]);
      expect(await take(tool, 'form.png', { isError: true })).toEqual([]);
      expect(await take('Read', 'form.png')).toEqual([]);
      expect(upload).toHaveBeenCalledTimes(1);
    } finally {
      await fs.rm(folder, { recursive: true });
    }
  });

  it('shows a picture once when the agent looks at its own screenshot', async () => {
    const { upload, collect } = start();
    const call = async (id: string, name: string) => {
      await collect({ id, phase: 'started', name, input: { file_path: 'form.png' } });
      return collect({ id, phase: 'completed', result: [claudeImage] });
    };
    const shot = 'mcp__playwright__browser_take_screenshot';
    expect((await call('a', shot)).images).toHaveLength(1);
    const read = await call('b', 'Read');
    expect(read).toEqual({ data: { id: 'b', phase: 'completed', result: [] }, images: [] });
    // A second screenshot of an unchanged page is still a result of its own.
    expect((await call('c', shot)).images).toHaveLength(1);
    expect(upload).toHaveBeenCalledTimes(2);
    // A file the run has not shown yet is a picture like any other.
    const other = start();
    await other.collect({ id: 'd', phase: 'started', name: 'Read', input: { file_path: 'a.png' } });
    const first = await other.collect({ id: 'd', phase: 'completed', result: [claudeImage] });
    expect(first.images).toHaveLength(1);
  });

  it('names a picture it does not store and never fails', async () => {
    const problem = async (data: string, upload?: any) => {
      const { collect, upload: used } = start(upload);
      const result = [{ type: 'image', data }];
      const { images } = await collect({ id: 'x', phase: 'completed', result });
      return { problem: (images[0] as { problem: string }).problem, calls: used.mock.calls.length };
    };
    const svg = Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    expect(await problem(svg)).toEqual({ problem: 'it is not a PNG, JPEG, GIF or WebP', calls: 0 });
    const large = Buffer.alloc(RUN_IMAGE_MAX_BYTES + 10).toString('base64');
    expect(await problem(large)).toEqual({ problem: 'it is larger than 5 MB', calls: 0 });
    const down = vi.fn(async () => Promise.reject(new Error('ECONNREFUSED')));
    expect(await problem(base64, down)).toEqual({ problem: 'it could not be saved', calls: 2 });
    const full = vi.fn(async () => Promise.reject(new PlatformError('this run is full', 409)));
    expect(await problem(base64, full)).toEqual({ problem: 'this run is full', calls: 1 });
  });

  it('shows a call with its pictures and ignores damaged references', () => {
    const at = '2027-01-01T10:00:00Z';
    const name = 'mcp__playwright__browser_take_screenshot';
    const images = [
      { id: ID, name: 'a.png' },
      { id: '../secret' },
      { problem: 'it is larger than 5 MB' },
    ];
    const items = conversationItems({ status: 'running' }, [
      { id: '1', type: 'tool', at, data: { id: 't', phase: 'started', name, input: {} } },
      { id: '2', type: 'tool', at, data: { id: 't', phase: 'completed', result: [], images } },
    ]);
    const [group] = items;
    if (group?.type !== 'tools') throw new Error('no tools');
    expect(group.calls[0]).toMatchObject({
      kind: 'browser',
      target: 'take screenshot',
      state: 'done',
    });
    expect(group.calls[0]!.images).toEqual([images[0], images[2]]);
    expect(groupLabel(group.calls)).toBe('Used the browser once');
  });
});
