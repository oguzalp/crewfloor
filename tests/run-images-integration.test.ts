import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createRequire } from 'node:module';
// Opt-in like integration.test.ts: needs the dedicated _test database.
const enabled = !!process.env.TEST_DATABASE_URL;
if (enabled) {
  if (!new URL(process.env.TEST_DATABASE_URL!).pathname.endsWith('_test'))
    throw new Error('Use a dedicated _test database');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const png = (size = 64) =>
  Buffer.concat([Buffer.from(SIGNATURE), Buffer.alloc(size, randomUUID())]);

describe.skipIf(!enabled)('Run pictures on PostgreSQL (#284)', () => {
  let sql: any, images: any, token: any, server: any, base: string, projectId: string;

  const activeRun = async () => {
    const id = randomUUID();
    const { token: raw, hash } = token.mintPlatformToken();
    const input = { projectId, provider: 'claude', prompt: 'fixture', platformTokenHash: hash };
    await sql`INSERT INTO runs(id,project_id,provider,prompt,status,input)
      VALUES(${id},${projectId},'claude','fixture','running',${sql.json(input)})`;
    return { id, token: raw as string };
  };
  const send = async (
    run: { id: string; token: string },
    body: Buffer,
    over: { token?: string; sha256?: string; toolCallId?: string } = {},
  ) => {
    const meta = {
      toolCallId: over.toolCallId ?? 't1',
      sha256: over.sha256 ?? createHash('sha256').update(body).digest('hex'),
      name: 'form.png',
      page: 'http://localhost:3000/signup',
    };
    const res = await fetch(`${base}/api/v1/runner/runs/${run.id}/platform/run_image`, {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-crewfloor-run-token': over.token ?? run.token,
        'x-crewfloor-run-image': encodeURIComponent(JSON.stringify(meta)),
      },
      body: new Uint8Array(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  const content = (id: string) => fetch(`${base}/api/v1/run-images/${id}/content`);

  beforeAll(async () => {
    const api = createRequire(new URL('../apps/api/package.json', import.meta.url));
    const express = api('express');
    await (await import('../apps/api/src/migrate')).migrate();
    sql = (await import('../apps/api/src/db')).sql;
    images = await import('../apps/api/src/run-images');
    token = await import('../apps/api/src/platform-token');
    const { platformRoutes } = await import('../apps/api/src/platform-routes');
    const { errorHandler } = await import('../apps/api/src/errors');
    const app = express();
    app.use('/api/v1', platformRoutes);
    app.use('/api/v1', images.runImageRoutes);
    app.use(errorHandler);
    await new Promise<void>((done) => (server = app.listen(0, '127.0.0.1', done)));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    [{ id: projectId }] = await sql`INSERT INTO projects(name,path)
      VALUES('Pictures',${'/pictures/' + randomUUID()}) RETURNING id`;
  });
  afterAll(async () => {
    await sql`DELETE FROM events WHERE run_id IN (SELECT id FROM runs WHERE project_id=${projectId})`;
    await sql`DELETE FROM runs WHERE project_id=${projectId}`;
    await sql`DELETE FROM projects WHERE id=${projectId}`;
    await new Promise((done) => server.close(done));
  });

  it('stores a 1 MB picture once and serves it as a picture only', async () => {
    const run = await activeRun();
    const body = png(1024 * 1024);
    const first = await send(run, body);
    expect(first.status).toBe(200);
    expect(await send(run, body)).toEqual(first);
    const list = await images.listRunImages(run.id);
    expect(list).toMatchObject([
      {
        id: first.body.id,
        name: 'form.png',
        page: 'http://localhost:3000/signup',
        mime: 'image/png',
      },
    ]);
    expect(list[0]).not.toHaveProperty('content');
    const res = await content(first.body.id);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(Buffer.from(await res.arrayBuffer()).equals(body)).toBe(true);
  });

  it('refuses what is no picture, damaged, too large or from another run', async () => {
    const run = await activeRun();
    const other = await activeRun();
    expect((await send(run, Buffer.from('<svg onload="alert(1)"/>'))).body.error).toContain(
      'Only PNG',
    );
    expect((await send(run, png(), { sha256: 'a'.repeat(64) })).body.error).toContain('damaged');
    expect((await send(run, png(5 * 1024 * 1024))).body.error).toBe(
      'A picture can be at most 5 MB',
    );
    expect((await send(run, png(), { token: other.token })).status).toBe(401);
    await sql`UPDATE runs SET status='completed' WHERE id=${run.id}`;
    expect((await send(run, png())).status).toBe(403);
    expect(await images.listRunImages(run.id)).toEqual([]);
  });

  it('keeps a run within its number and size of pictures', async () => {
    const fill = (id: string, n: number, size: number) => sql`
      INSERT INTO run_images(run_id,tool_call_id,mime,size,sha256,content)
      SELECT ${id}, 'f' || i, 'image/png', ${size}, 'x', '\\x00' FROM generate_series(1, ${n}) i`;
    const many = await activeRun();
    await fill(many.id, 99, 1);
    const both = await Promise.all([send(many, png()), send(many, png())]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const large = await activeRun();
    await fill(large.id, 10, 5 * 1024 * 1024);
    expect((await send(large, png())).body.error).toContain('reached 50 MB');
  });

  it('removes pictures with the events of a finished run, and the run says so', async () => {
    const [ended, live, fresh] = [await activeRun(), await activeRun(), await activeRun()];
    const ids: string[] = [];
    for (const run of [ended, live, fresh]) {
      ids.push((await send(run, png())).body.id);
      await sql`INSERT INTO events(id,run_id,source_id,sequence,type,data)
        VALUES(${randomUUID()},${run.id},${randomUUID()},1,'tool','{}')`;
    }
    for (const run of [ended, live]) {
      await sql`UPDATE run_images SET created_at=now() - interval '40 days' WHERE run_id=${run.id}`;
      await sql`UPDATE events SET at=now() - interval '40 days' WHERE run_id=${run.id}`;
    }
    await sql`UPDATE runs SET status='completed' WHERE id IN (${ended.id}, ${fresh.id})`;
    await images.pruneRunEvents(30);
    expect((await Promise.all(ids.map(content))).map((r) => r.status)).toEqual([404, 200, 200]);
    const left =
      await sql`SELECT run_id FROM events WHERE run_id IN (${ended.id},${live.id},${fresh.id})`;
    expect(left.map((e: any) => e.run_id).sort()).toEqual([live.id, fresh.id].sort());
    const removed = await sql`SELECT id FROM runs WHERE images_removed_at IS NOT NULL
      AND project_id=${projectId}`;
    expect(removed.map((r: any) => r.id)).toEqual([ended.id]);
  });
});
