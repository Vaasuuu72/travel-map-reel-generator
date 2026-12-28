// Headless entry used by scripts/render.mjs: exposes the same Director and exporter the app uses.
import 'maplibre-gl/dist/maplibre-gl.css';
import { sampleTrips } from './data/sample'; import { Director } from './engine/director'; import { exportMp4 } from './engine/exporter'; import { DEFAULTS, Settings, Trip } from './engine/types';
let d: Director;
(window as any).gc = {
  async init(trips: Trip[] | null, s: Partial<Settings> = {}, ratio = 2, detail = 256) { d = new Director({ detail }); d.setQuality(ratio); await d.load(trips ?? sampleTrips(), { ...DEFAULTS, ...s }); const t = d.timeline!; document.body.append(d.canvas); return { duration: t.duration, km: t.km, unique: t.unique, countries: t.countries, legs: t.legs.map((l) => ({ a: l.route.trip.from.name, b: l.route.trip.to.name, mode: l.route.trip.mode, km: Math.round(l.route.km), precise: l.route.precise, t0: l.t0, t1: l.t1, end: l.end })) }; },
  async still(t: number, type = 'image/jpeg', q = 0.9, fps = 0) { const T = performance.now(), ok = fps ? await d.film(t, fps) : await d.settle(t); return { ok, ms: performance.now() - T, url: d.canvas.toDataURL(type, q) }; },
  camera: (t: number) => d.timeline!.camera(t),
  async export(fps: 30 | 60, bitrate: number, from?: number, to?: number) { const b = await exportMp4(d, { fps, bitrate, from, to, progress: (i, n) => ((window as any).gcProgress = [i, n]) }); return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); }); },
};
