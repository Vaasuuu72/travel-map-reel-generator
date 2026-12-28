// Minimal reader for the ESA WorldCover Sentinel-2 cloud-optimised GeoTIFFs.
// Only what those files use: tiled, chunky uint16 x4, deflate, horizontal predictor.
import { inflate } from 'node:zlib';
import { promisify } from 'node:util';
import { fetch, EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

setGlobalDispatcher(new EnvHttpProxyAgent({ connections: 48, keepAliveTimeout: 30_000 }));
const inflateAsync = promisify(inflate);
export const S2_BUCKET = process.env.S2_BUCKET || 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com';

export async function get(url, headers = {}, tries = 5) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      if (r.status === 404 || r.status === 403) { await r.arrayBuffer(); return null; }
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) { last = e; await new Promise((s) => setTimeout(s, 250 * 2 ** i)); }
  }
  throw last;
}

const two = (n, w) => String(n).padStart(w, '0');
export const cellName = (lat, lon) =>
  `${lat < 0 ? 'S' : 'N'}${two(Math.abs(lat), 2)}${lon < 0 ? 'W' : 'E'}${two(Math.abs(lon), 3)}`;
const cellUrl = (n) => `${S2_BUCKET}/rgbnir/2021/${n.slice(0, 3)}/ESA_WorldCover_10m_2021_v200_${n}_S2RGBNIR.tif`;

const TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8 };

function parse(buf) {
  if (buf.toString('latin1', 0, 2) !== 'II') throw new Error('unexpected TIFF byte order');
  const big = buf.readUInt16LE(2) === 43;
  const u64 = (o) => Number(buf.readBigUInt64LE(o));
  let ifd = big ? u64(8) : buf.readUInt32LE(4);
  const levels = [];
  while (ifd && ifd + 8 < buf.length) {
    const n = big ? u64(ifd) : buf.readUInt16LE(ifd);
    let p = ifd + (big ? 8 : 2);
    const t = {};
    for (let i = 0; i < n; i++, p += big ? 20 : 12) {
      const tag = buf.readUInt16LE(p), type = buf.readUInt16LE(p + 2);
      const count = big ? u64(p + 4) : buf.readUInt32LE(p + 4);
      const vp = p + (big ? 12 : 8), size = (TYPE_SIZE[type] || 1) * count;
      const at = size <= (big ? 8 : 4) ? vp : big ? u64(vp) : buf.readUInt32LE(vp);
      if (![256, 257, 259, 317, 322, 324, 325].includes(tag)) continue;
      if (at + size > buf.length) return null; // header longer than we fetched
      const v = new Array(count);
      for (let k = 0; k < count; k++) v[k] = type === 3 ? buf.readUInt16LE(at + k * 2) : type === 16 ? u64(at + k * 8) : buf.readUInt32LE(at + k * 4);
      t[tag] = v;
    }
    levels.push({ width: t[256][0], height: t[257][0], block: t[322][0], predictor: t[317]?.[0] ?? 1, offsets: t[324], counts: t[325] });
    ifd = big ? u64(p) : buf.readUInt32LE(p);
  }
  return levels;
}

class LRU {
  constructor(max) { this.max = max; this.m = new Map(); }
  get(k) { const v = this.m.get(k); if (v !== undefined) { this.m.delete(k); this.m.set(k, v); } return v; }
  set(k, v) { this.m.set(k, v); if (this.m.size > this.max) this.m.delete(this.m.keys().next().value); return v; }
}
export { LRU };

const headers = new LRU(4000), blocks = new LRU(Number(process.env.BLOCK_CACHE || 14));

export function header(name) {
  return headers.get(name) ?? headers.set(name, (async () => {
    for (const len of [32768, 262144]) {
      const b = await get(cellUrl(name), { Range: `bytes=0-${len - 1}` });
      if (!b) return null;
      const h = parse(b); if (h) return h;
    }
    throw new Error('unreadable COG header ' + name);
  })().catch((e) => { headers.m.delete(name); throw e; }));
}

/** Decoded block { d: Uint16Array rgbn, w: stride in px }, cropped to the image; null when empty. */
export function block(name, level, lv, bx, by) {
  const key = `${name}/${level}/${bx}/${by}`;
  return blocks.get(key) ?? blocks.set(key, (async () => {
    const i = by * Math.ceil(lv.width / lv.block) + bx, off = lv.offsets[i], len = lv.counts[i];
    if (!len) return null;
    const raw = await inflateAsync(await get(cellUrl(name), { Range: `bytes=${off}-${off + len - 1}` }), { chunkSize: lv.block * lv.block * 8 });
    const a = new Uint16Array(raw.buffer, raw.byteOffset, raw.length >> 1);
    if (lv.predictor === 2) {
      const row = lv.block * 4;
      for (let y = 0, o = 0; y < lv.block; y++, o += row) for (let x = 4; x < row; x++) a[o + x] += a[o + x - 4];
    }
    const w = Math.min(lv.block, lv.width - bx * lv.block), h = Math.min(lv.block, lv.height - by * lv.block);
    if (w === lv.block && h === lv.block) return { d: a, w };
    const d = new Uint16Array(w * h * 4); for (let y = 0; y < h; y++) d.set(a.subarray(y * lv.block * 4, y * lv.block * 4 + w * 4), y * w * 4);
    return { d, w };
  })().catch((e) => { blocks.m.delete(key); throw e; }));
}
