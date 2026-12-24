/** After `astro build`: every internal link and image in dist/ must point at a file (and an id) that exists. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { site } from '../site.mjs';

const dist = path.resolve(import.meta.dirname, '../dist');
const base = new URL(site).pathname;
const files = (await fs.readdir(dist, { recursive: true })).filter((f) => f.endsWith('.html'));
const pages = new Map();
for (const file of files) pages.set(file, await fs.readFile(path.join(dist, file), 'utf8'));

const broken = [];
for (const [file, html] of pages) {
  const from = new URL(file.replace(/index\.html$/, ''), site);
  for (const [, raw] of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
    const to = new URL(raw.replaceAll('&amp;', '&'), from);
    // The 404 page names itself as /404/, which is never served.
    if (to.origin !== from.origin || to.pathname === `${base}404/`) continue;
    const inBase = to.pathname.startsWith(base);
    let target = decodeURIComponent(to.pathname.slice(base.length));
    if (!target || target.endsWith('/')) target += 'index.html';
    const exists =
      inBase &&
      (await fs.stat(path.join(dist, target)).then(
        (s) => s.isFile(),
        () => false,
      ));
    const id = decodeURIComponent(to.hash.slice(1));
    if (!exists || (id && pages.has(target) && !pages.get(target).includes(`id="${id}"`)))
      broken.push(`${file}: ${raw}`);
  }
}
if (broken.length) {
  console.error(`Broken links:\n${[...new Set(broken)].join('\n')}`);
  process.exit(1);
}
console.log(`Links OK in ${pages.size} pages`);
