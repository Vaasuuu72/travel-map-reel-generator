export const R = 6371.0088, EQUATOR = 40075.017;
export type V3 = [number, number, number];
const D = Math.PI / 180;

/** MapLibre's globe axes: +y north pole, +z at (0,0), +x at 90E. */
export const toVec = (lat: number, lon: number): V3 => {
  const c = Math.cos(lat * D); return [Math.sin(lon * D) * c, Math.sin(lat * D), Math.cos(lon * D) * c];
};
export const toLatLon = (v: ArrayLike<number>): [number, number] => {
  const l = Math.hypot(v[0], v[1], v[2]); return [Math.asin(Math.max(-1, Math.min(1, v[1] / l))) / D, Math.atan2(v[0], v[2]) / D];
};
export const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const norm = (a: V3): V3 => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const angle = (a: V3, b: V3) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smoother = (t: number) => { t = clamp(t); return t * t * t * (t * (t * 6 - 15) + 10); };
export const outExpo = (t: number) => (t >= 1 ? 1 : 1 - 2 ** (-10 * clamp(t)));

export function slerp(a: V3, b: V3, t: number): V3 {
  const w = angle(a, b); if (w < 1e-9) return a;
  const s = Math.sin(w), p = Math.sin((1 - t) * w) / s, q = Math.sin(t * w) / s;
  return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q];
}
export const haversine = (la1: number, lo1: number, la2: number, lo2: number) => angle(toVec(la1, lo1), toVec(la2, lo2)) * R;
/** Initial bearing in degrees. */
export function heading(a: V3, b: V3) {
  const [la1, lo1] = toLatLon(a), [la2, lo2] = toLatLon(b), dl = (lo2 - lo1) * D;
  return Math.atan2(Math.sin(dl) * Math.cos(la2 * D), Math.cos(la1 * D) * Math.sin(la2 * D) - Math.sin(la1 * D) * Math.cos(la2 * D) * Math.cos(dl)) / D;
}
