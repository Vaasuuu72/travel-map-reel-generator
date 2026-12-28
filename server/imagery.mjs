// Builds one 512px web-mercator satellite tile from real data only:
//   land   ESA WorldCover Sentinel-2 cloud-free median composite, 10 m (CC BY 4.0)
//   sea    depth-tinted bathymetry from the AWS/Mapzen Terrain Tiles (ETOPO1, GEBCO...)
//   relief hillshade from the same elevation data, strongest at low zoom
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { header, block, cellName, get, LRU } from './cog.mjs';

const DEM = process.env.DEM_URL || 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
const N = 512;
sharp.cache(false); sharp.concurrency(1);

// Under the ice sheets the elevation data is bedrock, often below sea level, so beyond
// 60 degrees land comes from Natural Earth's outline instead.
const LAND = gunzipSync(readFileSync(new URL('../public/graph/land.bin', import.meta.url)));
const landBit = (i, j) => { const b = Math.min(8999, Math.max(0, j)) * 18000 + (((i % 18000) + 18000) % 18000); return (LAND[b >> 3] >> (7 - (b & 7))) & 1; };
const onLand = (lat, lon) => (cover(lat, lon, 0.7, 0.7) + cover(lat, lon, -0.7, 0.7) + cover(lat, lon, 0.7, -0.7) + cover(lat, lon, -0.7, -0.7)) > 2;
function cover(lat, lon, du, dv) {
  const u = (lon + 180) * 50 - 0.5 + du, v = (90 - lat) * 50 - 0.5 + dv, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j;
  return (landBit(i, j) * (1 - a) + landBit(i + 1, j) * a) * (1 - b) + (landBit(i, j + 1) * (1 - a) + landBit(i + 1, j + 1) * a) * b;
}

const demCache = new LRU(160);
function demTile(z, x, y) {
  const w = 2 ** z; x = ((x % w) + w) % w;
  if (y < 0 || y >= w) return Promise.resolve(null);
  const k = `${z}/${x}/${y}`;
  return demCache.get(k) ?? demCache.set(k, (async () => {
    const b = await get(`${DEM}/${k}.png`); if (!b) return null;
    const { data, info } = await sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const out = new Float32Array(info.width * info.height);
    for (let i = 0, j = 0; i < out.length; i++, j += 3) out[i] = data[j] * 256 + data[j + 1] + data[j + 2] / 256 - 32768;
    return out;
  })().catch((e) => { demCache.m.delete(k); throw e; }));
}

/** Elevation on the output grid with a 1px border: (N+2)^2 metres. */
async function elevation(z, x, y) {
  const S = N + 2, out = new Float32Array(S * S);
  const dz = Math.min(z + 1, 13), k = 2 ** (z + 1 - dz); // k output px per DEM px beyond z13
  const px0 = x * N, py0 = y * N, jobs = new Map();
  const tx = (g) => Math.floor(g / k / 256);
  for (let ty = tx(py0 - 1); ty <= tx(py0 + N); ty++) for (let t = tx(px0 - 1); t <= tx(px0 + N); t++) jobs.set(`${t},${ty}`, demTile(dz, t, ty));
  const tiles = new Map(); for (const [key, p] of jobs) tiles.set(key, await p);
  for (let j = 0; j < S; j++) {
    const gy = py0 + j - 1, sy = Math.floor(gy / k), ty = Math.floor(sy / 256);
    for (let i = 0; i < S; i++) {
      const sx = Math.floor((px0 + i - 1) / k), t = Math.floor(sx / 256), d = tiles.get(`${t},${ty}`);
      out[j * S + i] = d ? d[(sy - ty * 256) * 256 + sx - t * 256] : NaN;
    }
  }
  for (let i = 0; i < out.length; i++) if (out[i] !== out[i]) out[i] = out[Math.max(0, i - 1)] || 0;
  if (dz > 10 && out.some((h) => h <= 0.5)) await seabed(out, S, px0, py0, 2 ** (z + 1 - 10));
  return out;
}

/** The elevation tiles stop carrying sea depth past zoom 10 (it reads 0), so closer views take it from there. */
async function seabed(out, S, px0, py0, k) {
  const tiles = new Map(), t0 = (g) => Math.floor(Math.floor((g - 1) / k - 1) / 256), t1 = (g) => Math.floor(Math.floor((g + N) / k + 1) / 256), jobs = [];
  for (let ty = t0(py0); ty <= t1(py0); ty++) for (let tx = t0(px0); tx <= t1(px0); tx++) jobs.push(demTile(10, tx, ty).then((d) => d && tiles.set(tx * 4096 + ty, d)));
  await Promise.all(jobs);
  const at = (X, Y) => { const tx = X >> 8, ty = Y >> 8, d = tiles.get(tx * 4096 + ty); return d ? d[(Y & 255) * 256 + (X & 255)] : 0; };
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const o = j * S + i; if (out[o] > 0.5) continue;
    const u = (px0 + i - 0.5) / k - 0.5, v = (py0 + j - 0.5) / k - 0.5, X = Math.floor(u), Y = Math.floor(v), a = u - X, b = v - Y;
    const h = (at(X, Y) * (1 - a) + at(X + 1, Y) * a) * (1 - b) + (at(X, Y + 1) * (1 - a) + at(X + 1, Y + 1) * a) * b; if (h < out[o]) out[o] = h;
  }
}

const lonOf = (px, n) => (px / n) * 360 - 180;
const latOf = (py, n) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n))) * 180) / Math.PI;

// Some tiles line up with the source so exactly that pixel centres fall on cell edges, where rounding error
// would send neighbours to the same cell and leave the next one empty. A hair's offset settles every tie one way.
const SNAP = 1e-4;
/** Sentinel-2 mean reflectance on the output grid: r,g,b,nir,weight interleaved. */
async function reflectance(z, x, y) {
  const n = N * 2 ** z, west = lonOf(x * N, n), east = lonOf((x + 1) * N, n);
  const north = latOf(y * N, n), south = latOf((y + 1) * N, n);
  const outRes = Math.min((east - west) / N, (north - south) / N);
  let level = 0; while (level < 4 && (2 ** (level + 1)) / 12000 <= outRes * 1.02) level++;
  const lvRes = 2 ** level / 12000, f = Math.max(1, Math.floor(outRes / lvRes)), res = lvRes * f;
  const pad = 2, mw = Math.ceil((east - west) / res) + 2 * pad + 1, mh = Math.ceil((north - south) / res) + 2 * pad + 1;
  const x0 = west - pad * res, y0 = north + pad * res; // mosaic origin
  const acc = new Float32Array(mw * mh * 5);
  const la0 = Math.floor(south - pad * res), la1 = Math.floor(north + pad * res), lo0 = Math.floor(x0), lo1 = Math.floor(east + pad * res);
  const jobs = [];
  for (let la = la0; la <= la1; la++) for (let lo = lo0; lo <= lo1; lo++) {
    if (la < -60 || la > 82) continue;
    const wl = ((lo + 540) % 360) - 180;
    jobs.push((async () => {
      const name = cellName(la, wl), h = await header(name); if (!h) return;
      const lv = h[level], B = lv.block, r = 1 / lv.width; // degrees per px
      const cx0 = Math.max(0, Math.floor((x0 - lo) / r)), cx1 = Math.min(lv.width - 1, Math.ceil((x0 + mw * res - lo) / r));
      const cy0 = Math.max(0, Math.floor((la + 1 - y0) / r)), cy1 = Math.min(lv.height - 1, Math.ceil((la + 1 - (y0 - mh * res)) / r));
      if (cx1 < cx0 || cy1 < cy0) return;
      const inner = [];
      for (let by = Math.floor(cy0 / B); by <= Math.floor(cy1 / B); by++) for (let bx = Math.floor(cx0 / B); bx <= Math.floor(cx1 / B); bx++)
        inner.push(block(name, level, lv, bx, by).then((got) => {
          if (!got) return; const { d, w: stride } = got;
          const xs = Math.max(cx0, bx * B), xe = Math.min(cx1, bx * B + B - 1), ys = Math.max(cy0, by * B), ye = Math.min(cy1, by * B + B - 1);
          const col = new Int32Array(xe - xs + 1);
          for (let i = xs; i <= xe; i++) col[i - xs] = Math.floor((lo + (i + 0.5) * r - x0) / res + SNAP);
          for (let j = ys; j <= ye; j++) {
            const my = Math.floor((y0 - (la + 1 - (j + 0.5) * r)) / res + SNAP); if (my < 0 || my >= mh) continue;
            let s = ((j - by * B) * stride + xs - bx * B) * 4;
            for (let i = 0; i < col.length; i++, s += 4) {
              const mx = col[i]; if (mx < 0 || mx >= mw || !(d[s] | d[s + 1] | d[s + 2])) continue;
              const o = (my * mw + mx) * 5;
              acc[o] += d[s]; acc[o + 1] += d[s + 1]; acc[o + 2] += d[s + 2]; acc[o + 3] += d[s + 3]; acc[o + 4]++;
            }
          }
        }));
      await Promise.all(inner);
    })());
  }
  await Promise.all(jobs);
  const full = f * f * 0.7, out = new Float32Array(N * N * 5);
  for (let o = 0; o < acc.length; o += 5) if (acc[o + 4]) { // to mean * coverage; cells catch f*f source pixels give or take a row, so 70% counts as covered
    const c = Math.min(1, acc[o + 4] / full), m = c / acc[o + 4];
    acc[o] *= m; acc[o + 1] *= m; acc[o + 2] *= m; acc[o + 3] *= m; acc[o + 4] = c;
  }
  for (let j = 0; j < N; j++) {
    const v = (y0 - latOf(y * N + j + 0.5, n)) / res - 0.5, vy = Math.floor(v), fy = v - vy;
    for (let i = 0; i < N; i++) {
      const u = (west + ((i + 0.5) * (east - west)) / N - x0) / res - 0.5, ux = Math.floor(u), fx = u - ux;
      const a = (vy * mw + ux) * 5, b = a + 5, c = a + mw * 5, d = c + 5, o = (j * N + i) * 5;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
      const w = acc[a + 4] * wa + acc[b + 4] * wb + acc[c + 4] * wc + acc[d + 4] * wd;
      out[o + 4] = w; if (w < 1e-4) continue;
      for (let k = 0; k < 4; k++) out[o + k] = (acc[a + k] * wa + acc[b + k] * wb + acc[c + k] * wc + acc[d + k] * wd) / w;
    }
  }
  return out;
}

const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v), ss = (a, b, v) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function boxBlur(src, r) {
  const tmp = new Float32Array(N * N), out = new Float32Array(N * N), w = 2 * r + 1;
  const pass = (a, b, st, ln) => {
    for (let q = 0; q < N; q++) {
      const o = q * ln; let s = 0; const at = (i) => a[o + (i < 0 ? 0 : i >= N ? N - 1 : i) * st];
      for (let i = -r; i <= r; i++) s += at(i);
      for (let i = 0; i < N; i++) { b[o + i * st] = s / w; s += at(i + r + 1) - at(i - r); }
    }
  };
  pass(src, tmp, 1, N); pass(tmp, out, N, 1); return out;
}

const plane = (a, k) => { const o = new Float32Array(N * N); for (let i = 0, j = k; i < o.length; i++, j += 5) o[i] = a[j]; return o; };

/** Fill gaps from surrounding valid pixels, nearest scale first. */
function neighbours(refl) {
  const w = plane(refl, 4), c = [0, 1, 2].map((k) => { const a = plane(refl, k); for (let i = 0; i < a.length; i++) a[i] *= w[i]; return a; });
  const levels = [3, 12, 48].map((r) => [boxBlur(w, r), ...c.map((a) => boxBlur(a, r))]);
  return (i, out) => { for (const [w, a, b, c] of levels) if (w[i] > 0.02) { out[0] = a[i] / w[i]; out[1] = b[i] / w[i]; out[2] = c[i] / w[i]; return true; } return false; };
}

// Depth ramp, metres -> linear-ish display RGB (0..1)
const SEA = [[0, 0.128, 0.262, 0.318], [40, 0.098, 0.214, 0.278], [200, 0.066, 0.152, 0.22], [1500, 0.046, 0.108, 0.172], [4000, 0.031, 0.075, 0.13], [6500, 0.018, 0.045, 0.088]];
function sea(d, out) {
  let i = 1; while (i < SEA.length - 1 && SEA[i][0] < d) i++;
  const a = SEA[i - 1], b = SEA[i], t = sat((d - a[0]) / (b[0] - a[0]));
  for (let k = 0; k < 3; k++) out[k] = a[k + 1] + (b[k + 1] - a[k + 1]) * t;
}
// Elevation tiles mix lake surface and lake bed here, in one-degree blocks. Shallow north, deep south is the truth of it.
const caspian = (la, lo) => lo > 46.4 && lo < 55.2 && la > 36.3 && la < 47.4;
const TONE = Float32Array.from({ length: 4097 }, (_, i) => Math.pow(1 - Math.exp(-(i * 8) / 2350), 0.86));
const tone = (v) => { if (!(v > 0)) return 0; v /= 8; if (v >= 4096) return 1; const i = v | 0; return TONE[i] + (TONE[i + 1] - TONE[i]) * (v - i); };

export async function renderTile(z, x, y) {
  const [elev, refl] = await Promise.all([elevation(z, x, y), reflectance(z, x, y)]);
  const S = N + 2, n = N * 2 ** z, rgb = Buffer.allocUnsafe(N * N * 3);
  let gaps = false, any = false, near = null, looked = false;
  for (let i = 4; i < refl.length; i += 5) { if (refl[i] < 0.98) gaps = true; if (refl[i] > 0) any = true; }
  const validBlur = gaps && any ? boxBlur(boxBlur(plane(refl, 4), 14), 14) : null;
  const relief = z <= 5 ? 1 : z >= 12 ? 0.32 : 1 - (z - 5) * 0.097;
  const c = [0, 0, 0], s = [0, 0, 0], q = [0, 0, 0];
  for (let j = 0; j < N; j++) {
    const lat = latOf(y * N + j + 0.5, n), cos = Math.cos((lat * Math.PI) / 180), mpp = (40075016 * cos) / n;
    const snowline = Math.max(-1, 5300 - Math.max(0, Math.abs(lat) - 25) ** 1.22 * 62);
    for (let i = 0; i < N; i++) {
      const p = j * N + i, o = p * 5, e = (j + 1) * S + i + 1, h = elev[e], w = refl[o + 4];
      // hillshade, light from the north-west
      const ex = Math.min(14, 1.6 * Math.pow(Math.max(1, mpp / 60), 0.62)) / (2 * mpp);
      const dx = (elev[e + 1] - elev[e - 1]) * ex, dy = (elev[e + S] - elev[e - S]) * ex;
      const il = 1 / Math.sqrt(dx * dx + dy * dy + 1), shade = (0.53 * dx + 0.53 * dy + 0.66) * il;
      const lit = sat(shade / 0.66 * 0.5);              // 0.5 = flat ground
      const R = refl[o], Gn = refl[o + 1], B = refl[o + 2], IR = refl[o + 3];
      let water = 0;
      const isSea = Math.abs(lat) > 60 ? h <= 0.5 && !onLand(lat, lonOf(x * N + i + 0.5, n)) : h <= 0.5, voidLand = 1 - w;
      if (w > 0.02) {
        const nd = (Gn - IR) / (Gn + IR + 1);
        water = ss(0.0, 0.28, nd) * ss(1900, 900, IR) * (1 - ss(2600, 4200, R));
        if (isSea) { water = Math.max(water, ss(1500, 800, IR) * ss(3200, 2200, R)); if (validBlur) water = Math.max(water, ss(0.96, 0.6, validBlur[p])); } // open water: NIR alone decides; silt fades out toward the edge of coverage
      }
      let sr = 0, sg = 0, sb = 0;
      const wantSea = w > 0.02 ? Math.max(water, isSea && w < 0.98 ? 1 - w : 0) : isSea ? 1 : 0;
      if (wantSea > 0) {
        const flat = caspian(lat, lonOf(x * N + i + 0.5, n)); sea(flat ? 12 + 420 * ss(45.6, 42.6, lat) : Math.max(0, -h), s);
        const k = flat ? 1 : 0.8 + 0.4 * Math.min(0.62, Math.max(0.38, lit)); /* cliffs must not shade the water beside them */ sr = s[0] * k; sg = s[1] * k; sb = s[2] * k;
        if (water > 0) { // reefs, shoals and turbid shallows show through where they are brighter than the depth tint
          const real = tone(Gn) * 0.66, t = 0.6 * water * ss(0.02, 0.12, real - sg) * (validBlur ? ss(0.62, 0.98, validBlur[p]) : 1);
          sr += (tone(R) * 0.66 - sr) * t; sg += (real - sg) * t; sb += (tone(B) * 0.7 - sb) * t;
        }
      }
      if (wantSea < 1) {
        c[0] = R; c[1] = Gn; c[2] = B;
        if (voidLand > 0.02) {
          const snow = ss(snowline - 500, snowline + 300, h);
          if (!looked) { looked = true; if (any) near = neighbours(refl); }
          if (!near || !near(p, q)) { q[0] = q[1] = q[2] = Math.abs(lat) > 58 ? 7600 : 1500; if (Math.abs(lat) > 58) q[2] = 8200; }
          q[0] += (7300 - q[0]) * snow; q[1] += (7600 - q[1]) * snow; q[2] += (8000 - q[2]) * snow;
          for (let k = 0; k < 3; k++) c[k] = c[k] * w + q[k] * voidLand;
        }
        const lum = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
        const k = 1 + (lit * 2 - 1) * 0.72 * relief;
        for (let m = 0; m < 3; m++) c[m] = tone(Math.max(0, lum + (c[m] - lum) * 1.42 - 170) * k);
      }
      const g = p * 3, l = 1 - wantSea;
      rgb[g] = 255 * sat(c[0] * l + sr * wantSea) + 0.5; rgb[g + 1] = 255 * sat(c[1] * l + sg * wantSea) + 0.5; rgb[g + 2] = 255 * sat(c[2] * l + sb * wantSea) + 0.5;
    }
  }
  return sharp(rgb, { raw: { width: N, height: N, channels: 3 } });
}
