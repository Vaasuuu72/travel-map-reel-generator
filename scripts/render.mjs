#!/usr/bin/env node
// Command-line render: the same page and Director as the app, frames piped to ffmpeg (x264).
//   npm run render -- --out film.mp4 [--trips my-trips.json] [--fps 60] [--jobs 3] [--crf 15] [--from 0 --to 10]
// Needs ffmpeg and a Chromium-family browser (CHROME_PATH, or an installed Chrome).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
const { values: a } = parseArgs({ options: { out: { type: 'string', default: 'great-circle.mp4' }, trips: { type: 'string' }, fps: { type: 'string', default: '30' }, jobs: { type: 'string', default: '1' }, crf: { type: 'string', default: '15' }, from: { type: 'string' }, to: { type: 'string' }, detail: { type: 'string', default: '256' }, settings: { type: 'string', default: '{}' }, url: { type: 'string' }, gpu: { type: 'boolean', default: false } } });
const fps = +a.fps, jobs = +a.jobs, file = a.trips ? JSON.parse(await readFile(a.trips, 'utf8')) : null, settings = { ...file?.settings, ...JSON.parse(a.settings) };
if (spawnSync('ffmpeg', ['-version']).error) { console.error('ffmpeg was not found on PATH.'); process.exit(1); }
let server, base = a.url; if (!base) { const port = 4700 + (process.pid % 200); base = `http://127.0.0.1:${port}`; server = spawn(process.execPath, [new URL('../server/index.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: port }, stdio: ['ignore', 'pipe', 'inherit'] }); await new Promise((ok, no) => { server.stdout.once('data', ok); server.once('exit', () => no(new Error('server did not start'))); }); }
const dir = await mkdtemp(join(tmpdir(), 'great-circle-')); const t0 = Date.now(); let done = 0, total = 1;
const args = a.gpu ? ['--ignore-gpu-blocklist'] : ['--ignore-gpu-blocklist', '--use-angle=swiftshader'];
const open = async () => {
  const b = await chromium.launch({ args, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }) }), p = await b.newPage({ viewport: { width: 600, height: 980 } });
  p.on('pageerror', (e) => console.error('page:', e.message)); await p.goto(`${base}/render.html`); await p.waitForFunction('window.gc', null, { timeout: 60000 });
  return { b, p, info: await p.evaluate(([t, s, d]) => window.gc.init(t, s, 2, d), [file?.trips ?? null, settings, +a.detail]) };
};
const part = async (page, k, f0, f1) => {
  const out = join(dir, `${k}.mp4`), ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(fps), '-i', '-', '-vf', 'scale=in_range=pc:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', a.crf, '-profile:v', 'high', '-level', fps > 30 ? '4.2' : '4.1', '-maxrate', '40M', '-bufsize', '60M', '-g', String(fps * 2), '-x264-params', 'aq-mode=3:aq-strength=1.0', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', '-threads', '2', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const closed = new Promise((ok, no) => ff.on('close', (c) => (c ? no(new Error('ffmpeg failed')) : ok())));
  for (let i = f0; i < f1; i++) { const r = await page.evaluate(([t, f]) => window.gc.still(t, 'image/jpeg', 1, f), [i / fps, fps]); if (!r.ok) console.error(`\nframe ${i}: imagery timed out`); if (!ff.stdin.write(Buffer.from(r.url.slice(23), 'base64'))) await new Promise((s) => ff.stdin.once('drain', s)); done++; if (done % 15 === 0) process.stdout.write(`\r${done}/${total} frames  ${(done / ((Date.now() - t0) / 1000)).toFixed(2)} fps   `); }
  ff.stdin.end(); await closed; return out;
};
try {
  const first = await open(), f0 = Math.round((+(a.from ?? 0)) * fps), f1 = Math.round((+(a.to ?? first.info.duration)) * fps), pages = [first]; total = f1 - f0; console.log(`${first.info.duration.toFixed(1)} s, ${total} frames, ${Math.round(first.info.km)} km`);
  while (pages.length < jobs) pages.push(await open());
  // many short chunks, so workers finish together; each starts on a keyframe
  const size = Math.max(fps * 2, Math.ceil(total / (jobs * 4) / fps) * fps), chunks = []; for (let f = f0; f < f1; f += size) chunks.push([f, Math.min(f1, f + size)]); const outs = []; let next = 0;
  await Promise.all(pages.map(async ({ p }) => { for (let k; (k = next++) < chunks.length;) outs[k] = await part(p, k, ...chunks[k]); }));
  await writeFile(join(dir, 'list.txt'), outs.map((o) => `file '${o}'`).join('\n'));
  if (spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'), '-c', 'copy', '-movflags', '+faststart', a.out], { stdio: 'inherit' }).status) throw new Error('joining failed');
  console.log(`\n${a.out}  ${((Date.now() - t0) / 1000).toFixed(0)} s`); await Promise.all(pages.map(({ b }) => b.close()));
} finally { server?.kill(); await rm(dir, { recursive: true, force: true }); }
