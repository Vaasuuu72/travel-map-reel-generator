// Owns the hidden map, builds routes and timeline, and renders any instant on demand.
// renderAt(t) is a pure function of t: preview, scrubbing and export share it.
import * as maplibregl from 'maplibre-gl';
import { DEM_TILES, Dem } from './dem';
import { R, smooth, toLatLon, toVec } from './geo';
import { Overlay, SANS, SERIF } from './overlay';
import { LOOKS, routeColor } from './palette';
import { flightRoute, lanes, surfaceRoute } from './paths';
import { Scene } from './scene';
import { FOV, H, Timeline, W, buildTimeline } from './timeline';
import type { Route, Settings, Trip } from './types';
import mapWorker from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import caslon from '@fontsource/libre-caslon-display/files/libre-caslon-display-latin-400-normal.woff2?url';
import caslonExt from '@fontsource/libre-caslon-display/files/libre-caslon-display-latin-ext-400-normal.woff2?url';
import sans from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2?url';
import sansExt from '@fontsource-variable/instrument-sans/files/instrument-sans-latin-ext-wght-normal.woff2?url';

maplibregl.setWorkerUrl(mapWorker);
const EXAG = 1.35;
let fonts: Promise<unknown> | null = null;
const loadFonts = () => (fonts ??= Promise.all([[SERIF, caslonExt, '400'], [SERIF, caslon, '400'], [SANS, sansExt, '400 700'], [SANS, sans, '400 700']].map(async ([f, u, weight], i) => {
  const face = new FontFace(f.replace(/"/g, ''), `url(${u})`, { weight, unicodeRange: i % 2 ? 'U+0000-00FF, U+0131, U+0152-0153, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122, U+2212' : 'U+0100-02BA, U+1E00-1E9F, U+1EF2-1EFF' });
  document.fonts.add(await face.load());
})));

export class Director {
  readonly canvas = document.createElement('canvas'); timeline: Timeline | null = null; routes: Route[] = [];
  private map: maplibregl.Map; private scene = new Scene(); private host = document.createElement('div'); private ctx: CanvasRenderingContext2D;
  private overlay: Overlay | null = null; private settings!: Settings; private ready: Promise<void>; private worker = new Worker(new URL('./router.worker.ts', import.meta.url), { type: 'module' });
  private seq = 0; private waiting = new Map<number, (v: any) => void>(); private lines = new Map<string, Promise<{ line: [number, number][]; precise: boolean; km?: number }>>(); private dem = new Dem(); private relief = false; private build = 0; private ratio = 1;

  constructor(opts: { detail?: number } = {}) {
    Object.assign(this.host.style, { position: 'fixed', left: '0', top: '0', width: `${W}px`, height: `${H}px`, opacity: '0', pointerEvents: 'none', zIndex: '-1' }); this.host.setAttribute('aria-hidden', 'true'); document.body.append(this.host);
    this.ctx = this.canvas.getContext('2d', { alpha: false })!; this.canvas.width = W; this.canvas.height = H;
    this.map = new maplibregl.Map({
      container: this.host, interactive: false, attributionControl: false, fadeDuration: 0, pixelRatio: 1, maxPitch: 75, center: [77, 24], zoom: 2, trackResize: false, centerClampedToGround: false, maxTileCacheZoomLevels: 6, refreshExpiredTiles: false,
      canvasContextAttributes: { antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance', contextType: 'webgl2' },
      style: {
        version: 8, projection: { type: 'vertical-perspective' }, light: { anchor: 'viewport' },
        sources: {
          sat: { type: 'raster', tiles: [`${location.origin}/tiles/sat/{z}/{x}/{y}.webp`], tileSize: opts.detail ?? 256, maxzoom: 13 },
          dem: { type: 'raster-dem', tiles: [`${new URL(DEM_TILES, location.href).href}/{z}/{x}/{y}.png`], tileSize: 256, maxzoom: 12, encoding: 'terrarium' },
        },
        layers: [{ id: 'space', type: 'background', paint: { 'background-color': '#04070d' } }, { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } }],
      },
    });
    this.map.setVerticalFieldOfView(FOV); this.map.on('error', (e) => console.warn('map:', e.error?.message ?? e));
    this.worker.onmessage = ({ data }) => { this.waiting.get(data.id)?.(data); this.waiting.delete(data.id); };
    this.ready = Promise.all([loadFonts(), new Promise<void>((ok) => this.map.once('style.load', () => { this.map.addLayer(this.scene as unknown as maplibregl.CustomLayerInterface); ok(); }))]).then(() => {});
  }

  /** Stage pixels per design pixel pair: 2 = 1080 x 1920. */
  setQuality(ratio: number) { if (ratio === this.ratio) return; this.ratio = ratio; this.map.setPixelRatio(ratio); this.canvas.width = Math.round(W * ratio); this.canvas.height = Math.round(H * ratio); }

  private line(t: Trip) {
    const k = [t.mode, t.from.lat, t.from.lon, t.to.lat, t.to.lon].join();
    if (!this.lines.has(k)) this.lines.set(k, new Promise((ok) => { const id = ++this.seq; this.waiting.set(id, ok); this.worker.postMessage({ id, mode: t.mode, from: [t.from.lat, t.from.lon], to: [t.to.lat, t.to.lon] }); }));
    return this.lines.get(k)!;
  }

  /** Resolves false if a newer call superseded this one. */
  async load(trips: Trip[], s: Settings): Promise<boolean> {
    const me = ++this.build; await this.ready; const fan = lanes(trips);
    const routes = await Promise.all(trips.map(async (t, i) => {
      let r: Route; if (t.mode === 'flight') r = flightRoute(t, s.arcHeight, fan[i]); else { const { line, precise, km } = await this.line(t); r = surfaceRoute(t, line, precise, km); }
      r.color = routeColor(s.palette, i, t.mode);
      if (s.relief) { // lift onto the exaggerated terrain
        const flat = t.mode !== 'flight', idx = flat ? Array.from({ length: r.n }, (_, k) => k) : [0, r.n - 1];
        const h = await this.dem.sample(idx.map((k) => toLatLon(r.ground.subarray(k * 3, k * 3 + 3)))), up = new Float64Array(r.pts), M = EXAG / (R * 1000);
        for (let k = 0; k < r.n; k++) { let e: number; if (flat) { e = 0; let w = 0; for (let j = -3; j <= 3; j++) { const q = h[Math.min(r.n - 1, Math.max(0, k + j))], g = 4 - Math.abs(j); e += q * g; w += g; } e = e / w + 25; } else { const u = r.cum[k]; e = h[0] * (1 - u) + h[1] * u; } for (let c = 0; c < 3; c++) up[k * 3 + c] = r.pts[k * 3 + c] + r.ground[k * 3 + c] * e * M; }
        r.pts = up;
      }
      return r;
    }));
    if (me !== this.build) return false;
    if (s.relief !== this.relief) { this.map.setTerrain(s.relief ? { source: 'dem', exaggeration: EXAG } : null); this.relief = s.relief; }
    this.routes = routes; this.settings = s; this.timeline = routes.length ? buildTimeline(routes, s) : null; this.overlay = this.timeline && new Overlay(this.timeline, s, (p) => { const l = routes.find((r) => r.trip.from === p || (r.trip.from.name === p.name && r.trip.from.lat === p.lat)), e = routes.find((r) => r.trip.to.name === p.name && r.trip.to.lat === p.lat); return l ? Math.hypot(l.pts[0], l.pts[1], l.pts[2]) : e ? Math.hypot(...(e.pts.subarray(-3) as unknown as [number, number, number])) : 1; });
    return true;
  }

  /** True when every tile this instant needs is in memory. */
  renderAt(t: number): boolean {
    if (!this.timeline) return true; const ok = this.drawMap(t);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = 1; this.ctx.drawImage(this.map.getCanvas(), 0, 0, this.canvas.width, this.canvas.height);
    this.drawType(t); return ok;
  }
  private drawType(t: number) { const c = this.timeline!.camera(t); if (this.scene.projector) this.overlay!.draw(this.ctx, this.canvas.width, t, this.scene.projector, toVec(c.lat, c.lon)); }

  private drawMap(t: number): boolean {
    const tl = this.timeline!, c = tl.camera(t), end = tl.legs[tl.legs.length - 1].end;
    this.map.jumpTo({ center: [c.lon, c.lat], zoom: c.zoom, pitch: c.pitch, bearing: c.bearing, padding: { top: 0, bottom: 58 * c.shift, left: 0, right: 0 } } as maplibregl.JumpToOptions);
    let ai = tl.legs.findIndex((l) => t < l.end); if (ai < 0) ai = tl.legs.length;
    this.scene.frame = { t, legs: tl.legs, active: ai, finale: Math.min(1, Math.max(0, (t - end) / 1.4)), weight: this.settings.lineWeight, grade: LOOKS[this.settings.look], dim: 0.3 + 0.7 * smooth(tl.intro - 0.9, tl.intro + 0.1, t), focus: [0.5, 0.5] };
    this.map.redraw(); return this.map.areTilesLoaded();
  }

  /** Fetches tiles along the camera's path in the background, so first playback is sharp. */
  async warm() {
    const me = this.build, tl = this.timeline; if (!tl) return; const seen = new Set<string>(), q: string[] = [];
    for (let t = 0; t < tl.duration; t += 0.35) {
      const c = tl.camera(t), z = Math.min(13, Math.max(0, Math.floor(c.zoom + 1))), n = 2 ** z, s = Math.sin((c.lat * Math.PI) / 180), x = ((c.lon + 180) / 360) * n, y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
      for (let dy = -3; dy <= 2; dy++) for (let dx = -1; dx <= 1; dx++) { const X = ((Math.floor(x + dx) % n) + n) % n, Y = Math.floor(y + dy), k = `/tiles/sat/${z}/${X}/${Y}.webp`; if (Y >= 0 && Y < n && !seen.has(k)) { seen.add(k); q.push(k); } }
    }
    await Promise.all(Array.from({ length: 4 }, async () => { for (let k; (k = q.shift()) && me === this.build;) await fetch(k, { priority: 'low' } as RequestInit).then((r) => r.arrayBuffer()).catch(() => {}); }));
  }

  /** Renders t and waits until it is final. For export and stills. */
  async settle(t: number, signal?: AbortSignal, limit = 45_000) {
    const t0 = performance.now(); let ok = this.renderAt(t), calm = ok ? 1 : 0;
    while (!ok || calm < 1) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (performance.now() - t0 > limit) return false;
      await new Promise((r) => setTimeout(r, 12)); ok = this.map.areTilesLoaded(); if (ok) { ok = this.renderAt(t); if (ok) calm++; }
    }
    return true;
  }
  /**
   * A finished export frame. When the camera is moving fast the map is averaged over a
   * 180-degree shutter, with as many samples as the speed calls for; the type stays sharp.
   */
  async film(t: number, fps: number, signal?: AbortSignal) {
    const ok = await this.settle(t, signal); if (!this.settings.motionBlur) return ok;
    const tl = this.timeline!, h = 0.25 / fps, a = tl.camera(Math.max(0, t - h)), b = tl.camera(Math.min(tl.duration, t + h)), mid = (a.zoom + b.zoom) / 2;
    const scale = (1024 * 2 ** mid) / Math.cos((b.lat * Math.PI) / 180) / 360, dl = ((b.lon - a.lon + 540) % 360) - 180;
    const px = Math.hypot((b.lat - a.lat) * scale, dl * scale * Math.cos((b.lat * Math.PI) / 180)) + Math.abs(b.zoom - a.zoom) * 0.69 * 560 + (Math.abs(b.bearing - a.bearing) * Math.PI * 700) / 180;
    const n = Math.min(9, Math.round(px / 7) * 2 + 1); if (n < 3) return ok;
    // the settled frame on the canvas is the middle sample; the rest fold into it as a running mean
    const at = Array.from({ length: n }, (_, i) => t - h + (2 * h * (i + 0.5)) / n), centre = (n - 1) / 2, projector = this.scene.projector; at.splice(centre, 1);
    this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = 1; this.ctx.drawImage(this.map.getCanvas(), 0, 0, this.canvas.width, this.canvas.height);
    for (let i = 1; i < n; i++) {
      const u = Math.min(tl.duration, Math.max(0, at[i - 1])); for (let k = 0; !this.drawMap(u) && k < 400; k++) await new Promise((r) => setTimeout(r, 12));
      this.ctx.globalAlpha = 1 / (i + 1); this.ctx.drawImage(this.map.getCanvas(), 0, 0, this.canvas.width, this.canvas.height);
    }
    this.ctx.globalAlpha = 1; this.scene.projector = projector; this.drawType(t); return ok;
  }
  destroy() { this.map.remove(); this.host.remove(); this.worker.terminate(); }
}
