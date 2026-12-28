// Great Circle server: static app + satellite / elevation tiles with a disk cache.
// It never receives trips. The only thing it sees is which map tiles are being looked at.
import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TilePool } from './pool.mjs';
import { get } from './cog.mjs';
import { BASE_ZOOM } from './satellite.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 4600), HOST = process.env.HOST || '127.0.0.1';
const CACHE = resolve(process.env.TILE_CACHE || join(ROOT, '.cache')), DEV = process.argv.includes('--dev');
const DEM = process.env.DEM_URL || 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.mp4': 'video/mp4' };
const pool = new TilePool(Number(process.env.TILE_WORKERS) || undefined), inflight = new Map();

/** Cache-through with request coalescing and atomic writes. */
function cached(key, make) {
  if (inflight.has(key)) return inflight.get(key);
  const file = join(CACHE, key);
  const p = readFile(file).catch(async () => {
    const buf = await make(); if (!buf) return null;
    await mkdir(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}`; await writeFile(tmp, buf); await rename(tmp, file);
    return buf;
  }).finally(() => inflight.delete(key));
  inflight.set(key, p); return p;
}

async function tile(res, kind, z, x, y) {
  const n = 2 ** z; if (z > 13 || y < 0 || y >= n || x < 0 || x >= n) return send(res, 404);
  const buf = kind === 'dem' ? await cached(`dem/${z}/${x}/${y}.png`, () => get(`${DEM}/${z}/${x}/${y}.png`))
    : await readFile(join(ROOT, 'public/tiles/sat', `${z}/${x}/${y}.webp`)).catch(() => null) // shipped: the whole world to zoom 6, and the sample year's close-ups
    ?? (z <= BASE_ZOOM ? null : await cached(`sat/${z}/${x}/${y}.webp`, () => pool.render(z, x, y)));
  if (!buf) return send(res, 404);
  res.writeHead(200, { 'content-type': kind === 'dem' ? 'image/png' : 'image/webp', 'content-length': buf.length, 'cache-control': 'public, max-age=2592000', 'access-control-allow-origin': '*' }); res.end(buf);
}
const send = (res, code, text = '') => { res.writeHead(code, { 'content-type': 'text/plain' }); res.end(text); };

async function file(req, res, dir, path) {
  const f = normalize(join(dir, path)); if (!f.startsWith(dir + sep)) return false;
  const s = await stat(f).catch(() => null); if (!s?.isFile()) return false;
  const h = { 'content-type': MIME[extname(f)] || 'application/octet-stream', 'content-length': s.size, 'cache-control': /\/assets\//.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache' };
  res.writeHead(200, h); req.method === 'HEAD' ? res.end() : createReadStream(f).pipe(res); return true;
}

let vite; if (DEV) vite = await (await import('vite')).createServer({ root: ROOT, server: { middlewareMode: true }, appType: 'spa' });

const server = http.createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname), m = path.match(/^\/tiles\/(sat|dem)\/(\d+)\/(\d+)\/(\d+)\.(?:webp|png)$/);
    if (m) return await tile(res, m[1], +m[2], +m[3], +m[4]);
    if (vite) return vite.middlewares(req, res);
    if (await file(req, res, join(ROOT, 'dist'), path === '/' ? 'index.html' : path)) return;
    if (await file(req, res, join(ROOT, 'public'), path)) return;
    extname(path) ? send(res, 404) : await file(req, res, join(ROOT, 'dist'), 'index.html') || send(res, 503, 'Run "npm run build" first.');
  } catch (e) { console.error(req.url, e.message); if (!res.headersSent) send(res, 502, 'upstream error'); else res.end(); }
});
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Set PORT to another one.` : e); process.exit(1); });
server.listen(PORT, HOST, () => console.log(`Great Circle  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
