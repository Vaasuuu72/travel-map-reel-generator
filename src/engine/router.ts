// Offline surface routing. Runs in a worker; all data comes from the app's own files.
//   road / rail / ferry lines: Overture Maps, OpenStreetMap contributors (ODbL)
//   sea mask for open-water crossings: Natural Earth 1:10m land (public domain)
import type { Mode } from './types';
export type LL = [number, number]; // [lat, lon]
export type Loader = (path: string) => Promise<Uint8Array | null>;
type Kind = 'road' | 'rail' | 'ferry';
interface Edge { a: number; b: number; k: number; len: number; p0: number; p1: number }
interface Graph { edges: Edge[]; xy: Float64Array; adj: Int32Array; ptr: Int32Array; comp: Int32Array; nodes: number }

const Q = 5000, D = Math.PI / 180;
const km = (la1: number, lo1: number, la2: number, lo2: number) => { // equirectangular is plenty at edge scale
  const x = (lo2 - lo1) * Math.cos(((la1 + la2) / 2) * D), y = la2 - la1; return Math.hypot(x, y) * 111.195;
};
const FACTOR: Record<Kind, number[]> = { road: [1, 1.06, 1.28], rail: [1, 1.7], ferry: [1] };

export class Router {
  private index?: Promise<Record<Kind, number[]>>;
  private tiles = new Map<string, Promise<Uint8Array | null>>();
  private sea?: Promise<Uint8Array>;
  constructor(private load: Loader) {}

  async route(from: LL, to: LL, mode: Mode): Promise<{ line: LL[]; precise: boolean; km?: number }> {
    const direct = { line: [from, to] as LL[], precise: false };
    const kinds: Kind[] = mode === 'car' ? ['road', 'ferry'] : mode === 'train' ? ['rail'] : ['ferry'];
    const span = Math.max(Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1]));
    if (span > 75) return direct; // nobody drives that in one leg, and the search would load half the planet
    const straight = km(...from, ...to);
    for (const pad of span > 14 ? [span * 0.25] : [Math.max(0.6, span * 0.3), Math.max(2.5, span * 0.9)]) {
      const box = [Math.min(from[0], to[0]) - pad, Math.min(from[1], to[1]) - pad, Math.max(from[0], to[0]) + pad, Math.max(from[1], to[1]) + pad];
      const g = await this.graph(kinds, box);
      const hit = g && this.search(g, from, to, mode === 'ferry' ? 45 : 30);
      if (hit && hit.km < straight * (mode === 'ferry' ? 1.7 : 3.4) + 60) return { ...hit, precise: true };
    }
    if (mode === 'ferry' && span < 60) { const s = await this.crossing(from, to); if (s) return { line: s, precise: true }; }
    return direct;
  }

  private async graph(kinds: Kind[], [s, w, n, e]: number[]): Promise<Graph | null> {
    this.index ??= this.load('graph/index.json').then((b) => JSON.parse(new TextDecoder().decode(b!)));
    const have = await this.index, edges: Edge[] = [], id = new Map<number, number>(), pts: number[] = [], loose: number[][] = [];
    for (const [ki, kind] of kinds.entries()) {
      for (let ty = Math.floor((s + 90) / 10); ty <= Math.floor((n + 90) / 10); ty++) for (let tx = Math.floor((w + 180) / 10); tx <= Math.floor((e + 180) / 10); tx++) {
        const q = ty * 36 + tx; if (!have[kind]?.includes(q)) continue;
        const key = `graph/${kind}/${q}.bin`; if (!this.tiles.has(key)) this.tiles.set(key, this.load(key));
        const b = await this.tiles.get(key); if (!b) continue;
        let p = 0, X = 0, Y = 0, pa = 0;
        const v = () => { let r = 0, m = 1, c; do { c = b[p++]; r += (c & 127) * m; m *= 128; } while (c > 127); return r % 2 ? -(r + 1) / 2 : r / 2; };
        const node = (raw: number) => { const k = raw * 3 + ki; let i = id.get(k); if (i === undefined) id.set(k, (i = id.size)); return i; };
        for (let i = v(); i > 0; i--) {
          const a = (pa += v()), bb = a + v(), k = v(), m = v(), p0 = pts.length / 2; let len = 0, inside = false, la0 = 0, lo0 = 0;
          for (let j = 0; j < m; j++) {
            X += v(); Y += v(); const lo = X / Q - 180, la = Y / Q - 90; pts.push(la, lo);
            if (la > s && la < n && lo > w && lo < e) inside = true;
            if (j) len += km(la0, lo0, la, lo); la0 = la; lo0 = lo;
          }
          if (!inside || m < 2) { pts.length = p0 * 2; continue; }
          const cls = k % 3; len *= 1 + Math.floor(k / 3) * 0.03; // true ground length, hairpins included
          const E: Edge = { a: node(a), b: node(bb), k: len * (kind === 'ferry' && kinds.length > 1 ? 2.2 : FACTOR[kind][cls] ?? 1.3), len, p0, p1: pts.length / 2 };
          edges.push(E); if (kind === 'ferry' && kinds.length > 1) loose.push([E.a, pts[p0 * 2], pts[p0 * 2 + 1]], [E.b, pts[E.p1 * 2 - 2], pts[E.p1 * 2 - 1]]);
        }
      }
    }
    if (!edges.length) return null;
    if (loose.length) { // tie ferry terminals to the nearest road vertex
      const cell = new Map<string, number[]>(), R = 0.05, roads = edges.filter((x) => x.p1 - x.p0 > 0);
      for (const x of roads) for (const [nd, i] of [[x.a, x.p0], [x.b, x.p1 - 1]]) { const c = `${Math.floor(pts[i * 2] / R)},${Math.floor(pts[i * 2 + 1] / R)}`; (cell.get(c) ?? cell.set(c, []).get(c)!).push(nd, pts[i * 2], pts[i * 2 + 1]); }
      const isFerry = new Set(loose.map((l) => l[0])), done = new Set<number>();
      for (const [nd, la, lo] of loose) {
        if (done.has(nd)) continue; done.add(nd); let best = 6, bi: number[] | null = null;
        for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = cell.get(`${Math.floor(la / R) + i},${Math.floor(lo / R) + j}`); if (c) for (let q = 0; q < c.length; q += 3) if (!isFerry.has(c[q])) { const d = km(la, lo, c[q + 1], c[q + 2]); if (d < best) { best = d; bi = [c[q], c[q + 1], c[q + 2]]; } } }
        if (bi) { const p0 = pts.length / 2; pts.push(la, lo, bi[1], bi[2]); edges.push({ a: nd, b: bi[0], k: best * 1.3 + 8, len: best, p0, p1: p0 + 2 }); }
      }
    }
    const N = id.size, ptr = new Int32Array(N + 1), up = new Int32Array(N).map((_, i) => i);
    const find = (x: number) => { while (up[x] !== x) x = up[x] = up[up[x]]; return x; };
    for (const x of edges) { ptr[x.a + 1]++; ptr[x.b + 1]++; up[find(x.a)] = find(x.b); }
    for (let i = 0; i < N; i++) ptr[i + 1] += ptr[i];
    const fill = ptr.slice(), adj = new Int32Array(edges.length * 2);
    edges.forEach((x, i) => { adj[fill[x.a]++] = i; adj[fill[x.b]++] = i; });
    return { edges, xy: Float64Array.from(pts), adj, ptr, comp: up.map((_, i) => find(i)), nodes: N };
  }

  /** Nearest vertex per connected component. */
  private snap(g: Graph, [la, lo]: LL, max: number) {
    const best = new Map<number, { d: number; e: number; i: number }>(), dl = max / 111, dn = dl / Math.cos(la * D);
    g.edges.forEach((x, e) => {
      const c = g.comp[x.a]; let b = best.get(c);
      for (let i = x.p0; i < x.p1; i++) {
        const y = g.xy[i * 2], z = g.xy[i * 2 + 1]; if (Math.abs(y - la) > dl || Math.abs(z - lo) > dn) continue;
        const d = km(la, lo, y, z); if (d < (b?.d ?? max)) best.set(c, (b = { d, e, i }));
      }
    });
    return best;
  }

  private search(g: Graph, from: LL, to: LL, max: number): { line: LL[]; km: number } | null {
    const A = this.snap(g, from, max), B = this.snap(g, to, max); let pick: any = null;
    for (const [c, a] of A) { const b = B.get(c); if (b && (!pick || a.d + b.d < pick.a.d + pick.b.d)) pick = { a, b }; }
    if (!pick) return null;
    const { a, b } = pick, ea = g.edges[a.e], eb = g.edges[b.e];
    const pt = (i: number): LL => [g.xy[i * 2], g.xy[i * 2 + 1]];
    const along = (i: number, j: number) => { const o: LL[] = []; if (i <= j) for (let q = i; q <= j; q++) o.push(pt(q)); else for (let q = i; q >= j; q--) o.push(pt(q)); return o; };
    const len = (p: LL[]) => p.reduce((s, q, i) => (i ? s + km(...p[i - 1], ...q) : 0), 0);
    const stretch = (x: Edge) => { let l = 0; for (let i = x.p0 + 1; i < x.p1; i++) l += km(...pt(i - 1), ...pt(i)); return x.len / (l || x.len || 1); };
    const wrap = (mid: LL[], L: number) => ({ line: [from, ...mid, to], km: a.d + b.d + L });
    if (a.e === b.e) { const m = along(a.i, b.i); return wrap(m, len(m) * stretch(ea)); }
    const cost = new Float64Array(g.nodes).fill(Infinity), via = new Int32Array(g.nodes).fill(-1), pos = new Map<number, LL>(), h = new Heap(), goal = pt(b.i);
    const est = (p: LL) => km(...p, ...goal);
    const open = (n: number, c: number, e: number, p: LL) => { if (c < cost[n]) { cost[n] = c; via[n] = e; pos.set(n, p); h.push(c + est(p), n); } };
    const r = ea.k / (ea.len || 1), rb = eb.k / (eb.len || 1);
    open(ea.a, len(along(a.i, ea.p0)) * r, -2, pt(ea.p0)); open(ea.b, len(along(a.i, ea.p1 - 1)) * r, -3, pt(ea.p1 - 1));
    const ga = len(along(eb.p0, b.i)) * rb, gb = len(along(eb.p1 - 1, b.i)) * rb;
    let end = Infinity, last = -1; const shut = new Uint8Array(g.nodes);
    while (h.size) {
      const [f, n] = h.pop(); if (f >= end) break; if (shut[n]) continue; shut[n] = 1;
      if (n === eb.a && cost[n] + ga < end) { end = cost[n] + ga; last = n; }
      if (n === eb.b && cost[n] + gb < end) { end = cost[n] + gb; last = n; }
      for (let q = g.ptr[n]; q < g.ptr[n + 1]; q++) { const x = g.edges[g.adj[q]], m = x.a === n ? x.b : x.a; if (!shut[m]) open(m, cost[n] + x.k, g.adj[q], pt(m === x.a && x.a !== x.b ? x.p0 : x.p1 - 1)); }
    }
    if (last < 0) return null;
    const parts: LL[][] = [last === eb.a ? along(eb.p0, b.i) : along(eb.p1 - 1, b.i)]; let n = last, total = len(parts[0]) * stretch(eb);
    while (via[n] >= 0) { const x = g.edges[via[n]], fwd = x.b === n; parts.push(fwd ? along(x.p0, x.p1 - 1) : along(x.p1 - 1, x.p0)); n = fwd ? x.a : x.b; total += x.len; }
    parts.push(via[n] === -2 ? along(a.i, ea.p0) : along(a.i, ea.p1 - 1));
    total += len(parts[parts.length - 1]) * stretch(ea);
    return wrap(parts.reverse().flat(), total);
  }

  /** Shortest water path on a 1/50 degree sea mask, pulled taut and kept off the shore. */
  private async crossing(from: LL, to: LL): Promise<LL[] | null> {
    this.sea ??= this.load('graph/land.bin').then((b) => b!); const land = await this.sea, S = 50, FW = 360 * S;
    const span = Math.max(Math.abs(from[0] - to[0]), Math.abs(from[1] - to[1])), pad = Math.max(1, span * 0.7);
    const st = Math.max(1, Math.ceil(((span + 2 * pad) * S) / 900)), x0 = Math.floor((Math.min(from[1], to[1]) - pad + 180) * S), y0 = Math.floor((90 - Math.max(from[0], to[0]) - pad) * S);
    const w = Math.ceil(((Math.abs(from[1] - to[1]) + 2 * pad) * S) / st), h = Math.ceil(((Math.abs(from[0] - to[0]) + 2 * pad) * S) / st);
    const dry = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const X = (((x0 + i * st) % FW) + FW) % FW, Y = y0 + j * st, b = Y * FW + X; dry[j * w + i] = Y < 0 || Y >= 180 * S ? 1 : (land[b >> 3] >> (7 - (b & 7))) & 1; }
    const wet = (i: number, j: number) => i >= 0 && j >= 0 && i < w && j < h && !dry[j * w + i];
    const shore = new Float32Array(w * h); for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { let c = 0; for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) if (!wet(i + a, j + b)) c++; shore[j * w + i] = c / 25; }
    const cell = (p: LL) => { const ci = Math.round(((p[1] + 180) * S - x0) / st), cj = Math.round(((90 - p[0]) * S - y0) / st); for (let r = 0; r < 60; r++) { let b = -1, bd = 1e9; for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (Math.max(Math.abs(i), Math.abs(j)) === r && wet(ci + i, cj + j) && i * i + j * j < bd) { bd = i * i + j * j; b = (cj + j) * w + ci + i; } if (b >= 0) return b; } return -1; };
    const a = cell(from), b = cell(to); if (a < 0 || b < 0) return null;
    const cost = new Float64Array(w * h).fill(Infinity), via = new Int32Array(w * h).fill(-1), q = new Heap(), bx = b % w, by = (b / w) | 0, cx = Math.cos(((from[0] + to[0]) / 2) * D);
    cost[a] = 0; q.push(0, a);
    while (q.size) {
      const [, n] = q.pop(); if (n === b) break; const i = n % w, j = (n / w) | 0;
      for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) if ((di || dj) && wet(i + di, j + dj)) {
        const m = (j + dj) * w + i + di, c = cost[n] + Math.hypot(di * cx, dj) * (1 + 2.5 * shore[m]);
        if (c < cost[m] - 1e-9) { cost[m] = c; via[m] = n; q.push(c + Math.hypot((bx - i - di) * cx, by - j - dj), m); }
      }
    }
    if (via[b] < 0) return null;
    const cells: number[] = []; for (let n = b; n >= 0; n = via[n]) cells.push(n); cells.reverse();
    const clear = (p: number, r: number) => { const x = p % w, y = (p / w) | 0, X = r % w, Y = (r / w) | 0, n = Math.max(Math.abs(X - x), Math.abs(Y - y)) * 2; for (let k = 0; k <= n; k++) { const c = Math.round(y + ((Y - y) * k) / n) * w + Math.round(x + ((X - x) * k) / n); if (dry[c] || shore[c] > 0.3) return false; } return true; };
    const taut = [cells[0]]; for (let i = 0; i < cells.length - 1;) { let k = cells.length - 1; while (k > i + 1 && !clear(cells[i], cells[k])) k--; taut.push(cells[k]); i = k; }
    return [from, ...taut.map((n): LL => [90 - (y0 + ((n / w) | 0) * st + 0.5) / S, (x0 + (n % w) * st + 0.5) / S - 180]), to];
  }
}

class Heap {
  private k: number[] = []; private v: number[] = [];
  get size() { return this.k.length; }
  push(k: number, v: number) { let i = this.k.length; this.k.push(k); this.v.push(v); while (i) { const p = (i - 1) >> 1; if (this.k[p] <= k) break; this.k[i] = this.k[p]; this.v[i] = this.v[p]; i = p; } this.k[i] = k; this.v[i] = v; }
  pop(): [number, number] {
    const r: [number, number] = [this.k[0], this.v[0]], k = this.k.pop()!, v = this.v.pop()!, n = this.k.length; if (!n) return r;
    let i = 0; for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && this.k[c + 1] < this.k[c]) c++; if (this.k[c] >= k) break; this.k[i] = this.k[c]; this.v[i] = this.v[c]; i = c; }
    this.k[i] = k; this.v[i] = v; return r;
  }
}
