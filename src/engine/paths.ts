import { R, V3, angle, cross, dot, norm, slerp, toVec } from './geo';
import type { Route, Trip } from './types';

const finish = (trip: Trip, ground: Float64Array, pts: Float64Array, km: number, precise: boolean): Route => {
  const n = ground.length / 3, cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    const a = i * 3 - 3, b = i * 3;
    cum[i] = cum[i - 1] + Math.hypot(ground[b] - ground[a], ground[b + 1] - ground[a + 1], ground[b + 2] - ground[a + 2]);
  }
  const total = cum[n - 1] || 1; for (let i = 0; i < n; i++) cum[i] /= total;
  return { trip, ground, pts, cum, n, km, precise, color: [1, 1, 1] };
};

/**
 * A great circle, lifted off the surface so it reads as an arc under a tilted camera.
 * It also bows a little to the right of travel, which keeps an out-and-back pair apart.
 * Repeats of the same flight take wider lanes (`fan` from `lanes`), so a commute draws as a sheaf, not one line.
 * Distance is always the true great-circle length.
 */
export function flightRoute(trip: Trip, height = 1, fan = 1): Route {
  const a = toVec(trip.from.lat, trip.from.lon), b = toVec(trip.to.lat, trip.to.lon), w = angle(a, b);
  const n = Math.max(48, Math.min(260, Math.round(40 + w * 200)));
  let side = cross(a, b); side = Math.hypot(...side) < 1e-9 ? norm(cross(a, [0, 1, 0.01])) : norm(side);
  const lift = Math.min(0.13, w * 0.155) * height, bow = -Math.min(0.09, w * 0.075) * Math.min(1.3, height + 0.25) * fan;
  const ground = new Float64Array(n * 3), pts = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), s = Math.sin(Math.PI * t), k = bow * s;
    const p = slerp(a, b, t), g = norm([p[0] + side[0] * k, p[1] + side[1] * k, p[2] + side[2] * k]);
    const h = 1 + lift * Math.pow(s, 0.9) * (1 - 0.12 * Math.abs(2 * t - 1));
    for (let j = 0; j < 3; j++) { ground[i * 3 + j] = g[j]; pts[i * 3 + j] = g[j] * h; }
  }
  return finish(trip, ground, pts, w * R, true);
}

/** How much wider than the first each flight bows: 1 for a first flight, then stepping out for every repeat in the same direction. */
export function lanes(trips: Trip[]): number[] {
  const key = (t: Trip) => (t.mode === 'flight' ? [t.from.lat, t.from.lon, t.to.lat, t.to.lon].map((x) => x.toFixed(2)).join() : ''), total = new Map<string, number>(), seen = new Map<string, number>();
  for (const t of trips) total.set(key(t), (total.get(key(t)) ?? 0) + 1);
  return trips.map((t) => { const k = key(t), i = k ? seen.get(k) ?? 0 : 0; seen.set(k, i + 1); return 1 + i * Math.min(0.8, 3 / Math.max(1, total.get(k)! - 1)); });
}

/** A surface path from [lat, lon] pairs: length measured first, then rounded and resampled for drawing. */
export function surfaceRoute(trip: Trip, line: [number, number][], precise: boolean, known?: number): Route {
  let v: V3[] = line.map(([la, lo]) => toVec(la, lo)).filter((p, i, a) => !i || angle(p, a[i - 1]) > 1e-7);
  if (v.length < 2) v = [toVec(trip.from.lat, trip.from.lon), toVec(trip.to.lat, trip.to.lon + 1e-4)];
  let km = 0; for (let i = 1; i < v.length; i++) km += angle(v[i - 1], v[i]) * R;
  if (known) km = known;
  for (let k = 0; k < 2; k++) { // Chaikin corner cutting
    const o: V3[] = [v[0]];
    for (let i = 0; i < v.length - 1; i++) o.push(slerp(v[i], v[i + 1], 0.25), slerp(v[i], v[i + 1], 0.75));
    o.push(v[v.length - 1]); v = o;
  }
  const cum = [0]; for (let i = 1; i < v.length; i++) cum.push(cum[i - 1] + angle(v[i - 1], v[i]));
  const L = cum[cum.length - 1], n = Math.max(24, Math.min(1400, Math.round((L * R) / 0.35))), g = new Float64Array(n * 3);
  for (let i = 0, k = 1; i < n; i++) {
    const d = (L * i) / (n - 1); while (k < v.length - 1 && cum[k] < d) k++;
    const p = norm(slerp(v[k - 1], v[k], (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1))); g.set(p, i * 3);
  }
  return finish(trip, g, g, km, precise);
}

/** Position at fraction p along the route. */
export function at(r: Route, p: number, src: Float64Array = r.pts): V3 {
  if (p <= 0) return [src[0], src[1], src[2]];
  const e = (r.n - 1) * 3; if (p >= 1) return [src[e], src[e + 1], src[e + 2]];
  let lo = 0, hi = r.n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; r.cum[m] <= p ? (lo = m) : (hi = m); }
  const t = (p - r.cum[lo]) / (r.cum[hi] - r.cum[lo] || 1), a = lo * 3, b = hi * 3;
  return [src[a] + (src[b] - src[a]) * t, src[a + 1] + (src[b + 1] - src[a + 1]) * t, src[a + 2] + (src[b + 2] - src[a + 2]) * t];
}
/** Largest angular spread of the route from its midpoint, for framing. */
export const spread = (r: Route) => { const m = norm(at(r, 0.5, r.ground)); let w = 1; for (let i = 0; i < r.n; i += 4) w = Math.min(w, dot(m, r.ground.subarray(i * 3, i * 3 + 3))); return 2 * Math.acos(Math.max(-1, Math.min(1, w))); };
