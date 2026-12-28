import { V3, angle, slerp, clamp, dot, mix, norm, smooth, smoother, toLatLon, toVec, heading } from './geo';
import { at, spread } from './paths';
import type { Route, Settings } from './types';

export const W = 540, H = 960, FOV = 36.87; // CSS-pixel stage; exported at 2x
export interface Leg { route: Route; t0: number; t1: number; end: number; km0: number }
export interface Camera { lat: number; lon: number; zoom: number; pitch: number; bearing: number; shift: number }
export interface Timeline {
  duration: number; asked: number; intro: number; outro: number; legs: Leg[]; km: number;
  unique: number; countries: number; globeFinale: boolean; camera(t: number): Camera;
}

/** Zoom measured as globe size, independent of latitude. rad = angle that should span `px` CSS pixels. */
const fit = (rad: number, px: number) => Math.log2((px * 2 * Math.PI) / (512 * Math.max(rad, 1e-4)));
const ease = (p: number) => { p = clamp(p); return mix(p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) ** 2, smoother(p), 0.35); };
export const legProgress = (l: Leg, t: number) => ease((t - l.t0) / (l.t1 - l.t0));

const DT = 1 / 60;
function gaussian(src: Float64Array, stride: number, sigma: number) {
  const n = src.length / stride, r = Math.ceil((sigma * 3) / DT), k = new Float64Array(2 * r + 1); let s = 0;
  for (let i = -r; i <= r; i++) s += k[i + r] = Math.exp(-0.5 * ((i * DT) / sigma) ** 2);
  const out = new Float64Array(src.length);
  for (let i = 0; i < n; i++) for (let j = -r; j <= r; j++) {
    const q = (i + j < 0 ? 0 : i + j >= n ? n - 1 : i + j) * stride, w = k[j + r] / s;
    for (let c = 0; c < stride; c++) out[i * stride + c] += src[q + c] * w;
  }
  return out;
}

export function buildTimeline(routes: Route[], s: Settings): Timeline {
  const near = s.closeness * 0.9;
  // --- pacing
  const travel = routes.map((r) => clamp(1.25 + 0.6 * Math.log2(1 + r.km / 140), 1.7, 3.9));
  const dwell = routes.map((r) => (r.trip.linger ? 1.25 : 0.42));
  const brisk = s.length > 0 && s.length <= 45, intro = s.intro ? (brisk ? 3 : 4.1) : 0.9, outro = brisk ? 6.8 : 8.8;
  let body = travel.reduce((a, b) => a + b, 0) + dwell.reduce((a, b) => a + b, 0);
  const k = s.length ? Math.max(0.2, (s.length - intro - outro) / body) : body > 68 ? 68 / body : 1;
  body *= k;
  const legs: Leg[] = []; let t = intro, km = 0;
  routes.forEach((route, i) => { const t1 = t + travel[i] * k, end = t1 + dwell[i] * k; legs.push({ route, t0: t, t1, end, km0: km }); t = end; km += route.km; });
  const duration = t + outro;

  // --- framing
  const isFlight = (r: Route) => r.trip.mode === 'flight';
  const wide = routes.map((r) => clamp(fit(spread(r), isFlight(r) ? 470 : 520), 1.95, 9.4) + near * (isFlight(r) ? 0.35 : 0.8));
  const stop = (i: number) => { // zoom while standing at the start of leg i
    const a = routes[i - 1], b = routes[i];
    const f = Math.max(...[a, b].filter(Boolean).map((r) => fit(spread(r), 520)));
    return clamp(f + 0.7, 6.3, 8.5) + (a?.trip.linger ? 0.95 : 0) + near;
  };
  const all: V3[] = routes.flatMap((r) => { const o: V3[] = []; for (let i = 0; i <= 12; i++) o.push(norm(at(r, i / 12, r.ground))); return o; });
  // smallest cap holding the network (iterative minimax centre)
  let hub: V3 = norm(all.reduce((a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], [1e-6, 0, 0] as V3));
  for (let i = 0; i < 400; i++) { let far = all[0], m = 2; for (const p of all) { const d = dot(p, hub); if (d < m) { m = d; far = p; } } const e = 0.5 / (i + 2); hub = norm([mix(hub[0], far[0], e), mix(hub[1], far[1], e), mix(hub[2], far[2], e)]); }
  const reach = Math.max(...all.map((p) => angle(p, hub)));
  const globeFinale = reach > 0.42, zEnd = globeFinale ? 1.31 : clamp(fit(reach * 2, 430), 1.31, 7.6);
  const [hubLat, hubLon] = toLatLon(hub);

  // --- raw camera track, then Gaussian low-pass: zero-lag and continuous in every derivative
  const n = Math.ceil(duration / DT) + 2, pos = new Float64Array(n * 3), z = new Float64Array(n), pi = new Float64Array(n), be = new Float64Array(n), sh = new Float64Array(n);
  const home = toVec(routes[0].trip.from.lat, routes[0].trip.from.lon);
  const headings = legs.map((l) => { const a = heading(norm(at(l.route, 0, l.route.ground)), norm(at(l.route, 1, l.route.ground))); let h = a; while (h > 90) h -= 180; while (h < -90) h += 180; return clamp(h * 0.28, -20, 20); });
  const zs0 = stop(0), endT = legs[legs.length - 1].end;
  for (let i = 0; i < n; i++) {
    const T = i * DT; let p: V3, zz: number, pp: number, bb: number, ss = 0;
    if (T < intro) {
      const dive = (T - (s.intro ? 0.9 : 0)) / Math.max(0.01, intro - (s.intro ? 0.9 : 0)), u = smoother(clamp(dive)), aim = smoother(clamp(dive * 1.7)); // turn to face home while still high, then fall straight
      const [la, lo] = toLatLon(home), back = (1 - aim) * (s.intro ? 1 : 0);
      p = toVec(mix(la, 12, back * 0.55), lo - 26 * back - 5 * back * (1 - T / intro)); zz = mix(zs0, s.intro ? 1.25 : zs0 - 1, 1 - u); pp = s.intro ? mix(0, 44, u) : 44; bb = 0;
    } else if (T < endT) {
      const j = legs.findIndex((l) => T < l.end), l = legs[j], u = clamp((T - l.t0) / (l.t1 - l.t0)), q = legProgress(l, T);
      const a = stop(j), b = j === legs.length - 1 ? Math.min(isFlight(l.route) ? 4.6 : 6.2, stop(j + 1)) : stop(j + 1), w = Math.min(wide[j], Math.min(a, b) - 0.1);
      const lead = clamp(q + 0.07 * Math.sin(Math.PI * q));
      p = norm(at(l.route, lead, l.route.ground));
      const hold = Math.sin(Math.PI * u) ** 0.85; zz = mix(mix(a, b, smoother(u)), w, hold);
      const deep = smooth(1.9, 4.6, zz); pp = mix(26, isFlight(l.route) ? 50 : 54, deep); bb = headings[j];
    } else {
      const u = clamp((T - endT) / outro), drift = globeFinale ? mix(-9, 7, u) : 0;
      p = toVec(clamp(hubLat, -45, 45) * (globeFinale ? 0.86 : 1), hubLon + drift); zz = zEnd + 0.05 * u; pp = globeFinale ? 0 : 18; bb = 0; ss = 1;
      const g = smoother((T - endT) / 2.1); // one long exhale from the last city out to the whole network
      if (g < 1) { const k = i - 1 - Math.floor((T - endT) / DT); p = slerp([pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]], p, smoother((T - endT) / 1.8)); zz = mix(z[k], zz, g); pp = mix(pi[k], pp, g); ss = g; }
    }
    pos.set(p, i * 3); z[i] = zz; pi[i] = pp * (s.tilt / 0.75); be[i] = bb * Math.min(1, s.tilt * 1.6); sh[i] = ss;
  }
  const P = gaussian(pos, 3, 0.26), Z = gaussian(z, 1, 0.3), PI = gaussian(pi, 1, 0.45), B = gaussian(be, 1, 1.05), S = gaussian(sh, 1, 0.55);
  const camera = (tt: number): Camera => {
    const f = clamp(tt / DT, 0, n - 1.001), i = Math.floor(f), u = f - i, g = (a: Float64Array) => mix(a[i], a[i + 1], u);
    const v: V3 = [0, 1, 2].map((c) => mix(P[i * 3 + c], P[i * 3 + 3 + c], u)) as V3, [lat, lon] = toLatLon(v), la = clamp(lat, -84, 84);
    return { lat: la, lon, zoom: g(Z) + Math.log2(Math.cos((la * Math.PI) / 180)), pitch: clamp(g(PI), 0, 68), bearing: g(B), shift: g(S) };
  };
  const key = (p: { name: string; country: string }) => `${p.name}|${p.country}`, start = key(routes[0].trip.from);
  const all_ = new Map(routes.flatMap((r) => [r.trip.from, r.trip.to]).map((p) => [key(p), p])), dest = new Set(all_.keys()); dest.delete(start); // home is where you left from, not a destination
  return { duration, asked: s.length, intro, outro, legs, km, unique: dest.size, countries: new Set([...all_.values()].map((p) => p.country).filter(Boolean)).size, globeFinale, camera };
}
