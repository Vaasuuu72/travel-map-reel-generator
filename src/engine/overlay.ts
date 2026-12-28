// The typographic half of a frame, drawn on a 1080 x 1920 design grid.
import { EQUATOR, angle, clamp, dot, mix, norm, outExpo, smooth, smoother, toVec } from './geo';
import { at } from './paths';
import { css } from './palette';
import type { Projector } from './scene';
import { FOV, Leg, Timeline, legProgress } from './timeline';
import type { Mode, Place, Settings } from './types';

export const SERIF = '"GC Caslon"', SANS = '"GC Sans"';
type C = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const KM_MI = 0.621371, INK = '#F4F1EA';
const key = (p: Place) => `${p.name}|${p.country}`;
const BY: Record<Mode, string> = { flight: 'By air', car: 'By road', train: 'By rail', ferry: 'By sea' };

export class Overlay {
  private widths = new Map<string, number>();
  private finaleLabels: { p: Place; dx: number; align: CanvasTextAlign; dy: number }[] | null = null;
  constructor(private tl: Timeline, private s: Settings, private radius: (p: Place) => number = () => 1) {}
  private vec(p: Place): [number, number, number] { const r = this.radius(p); return toVec(p.lat, p.lon).map((v) => v * r) as [number, number, number]; }

  private dist(km: number) { return Math.round(this.s.units === 'mi' ? km * KM_MI : km); }
  private get unit() { return this.s.units === 'mi' ? 'mi' : 'km'; }

  /** Per-character setting: lets us track caps and hold digits in fixed slots, in every browser. */
  private text(c: C, str: string, x: number, y: number, o: { font: string; size: number; weight?: number; track?: number; align?: 'left' | 'center' | 'right'; fill?: string | CanvasGradient; alpha?: number; tab?: boolean; shadow?: number; pool?: number; max?: number }) {
    let { size, track = 0 } = o; const a = o.alpha ?? 1; if (a <= 0.003 || !str) return 0;
    const font = `${o.weight ?? 400} 100px ${o.font}`; c.save(); c.font = font;
    const w = (ch: string, nx = '') => { const k = `${font}${ch}\u0000${nx}`; let v = this.widths.get(k); if (v === undefined) { v = nx ? c.measureText(ch + nx).width - c.measureText(nx).width : c.measureText(ch).width; this.widths.set(k, v); } return v / 100; };
    const digit = o.tab ? Math.max(...[...'0123456789'].map((d) => w(d))) : 0, chars = [...str];
    const adv = chars.map((ch, i) => (o.tab && /\d/.test(ch) ? digit : w(ch, o.tab ? '' : chars[i + 1])));
    let total = adv.reduce((p, q) => p + q, 0) * size + track * (chars.length - 1);
    if (o.max && total > o.max) { const k = o.max / total; size *= k; track *= k; total = o.max; }
    c.font = `${o.weight ?? 400} ${size}px ${o.font}`; c.fillStyle = o.fill ?? INK; c.globalAlpha *= a; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    let px = x - (o.align === 'center' ? total / 2 : o.align === 'right' ? total : 0);
    const place = (fn: (ch: string, x: number) => void) => { let q = px; chars.forEach((ch, i) => { fn(ch, q + (o.tab && /\d/.test(ch) ? ((digit - w(ch)) * size) / 2 : 0)); q += adv[i] * size + track; }); };
    if (o.pool) { // a soft darkening behind the word, invisible except over snow and sand
      c.save(); c.translate(px + total / 2, y - size * 0.35); c.scale(total / 2 + 95, size * 0.5 + 58); const g = c.createRadialGradient(0, 0, 0, 0, 0, 1); [1, 0.86, 0.5, 0.16, 0].forEach((k, i) => g.addColorStop(i / 4, `rgba(3,7,14,${o.pool! * k})`)); c.fillStyle = g; c.fillRect(-1, -1, 2, 2); c.restore();
    }
    if (o.shadow !== 0) { c.save(); c.shadowColor = `rgba(3,7,14,${Math.min(1, 0.75 * (o.shadow ?? 1))})`; c.shadowBlur = Math.max(10, size * 0.3) * (c.getTransform().a || 1); place((ch, q) => c.fillText(ch, q, y)); c.restore(); }
    place((ch, q) => c.fillText(ch, q, y)); c.restore(); return total;
  }
  private gold(c: C, y: number, size: number, t: number) {
    const g = c.createLinearGradient(300, y - size * 0.78, 520, y + size * 0.06), s = (t * 0.11) % 1.6 - 0.3; // a slow sheen crosses the metal
    const stops: [number, string][] = [[0, '#F6E2B2'], [0.45, '#DDB56A'], [1, '#B98A47']]; stops.forEach(([p, k]) => g.addColorStop(p, k));
    if (s > 0.02 && s < 0.98) g.addColorStop(s, '#FFF3D2'); return g;
  }

  draw(c: C, W: number, t: number, P: Projector, center: [number, number, number]) {
    const tl = this.tl, k = W / 1080, end = tl.legs[tl.legs.length - 1].end, f = t - end;
    c.save(); c.scale(k, k);
    const pr = (v: ArrayLike<number>) => { const p = P.project(v); return { x: p.x / k, y: p.y / k, visible: p.visible }; };
    let ai = tl.legs.findIndex((l) => t < l.end); if (ai < 0) ai = tl.legs.length - 1;
    const leg = tl.legs[ai], q = legProgress(leg, t), km = t < tl.intro ? 0 : leg.km0 + leg.route.km * q;
    this.places(c, t, ai, q, pr, f, center);
    if (f > 0) this.finale(c, f, t, pr, center, P);
    // --- running total
    const on = smooth(tl.intro - 0.7, tl.intro + 0.1, t);
    if (on > 0) {
      const y = 322 + (1 - on) * -18, size = 176;
      if (this.s.title) this.text(c, this.s.title.toUpperCase(), 540, 160, { font: SANS, size: 27, weight: 600, track: 9, align: 'center', fill: '#E3C485', alpha: on * 0.9, max: 800 });
      this.text(c, this.dist(km).toLocaleString('en-US'), 540, y, { font: SERIF, size, align: 'center', tab: true, fill: this.gold(c, y, size, t), alpha: on, max: 900 });
      this.text(c, this.s.units === 'mi' ? 'MILES' : 'KILOMETRES', 545, y + 58, { font: SANS, size: 25, weight: 500, track: 10, align: 'center', fill: '#E3C485', alpha: on * 0.88 });
    }
    if (this.s.intro) this.opening(c, t);
    this.rail(c, t, ai);
    c.restore();
  }

  private opening(c: C, t: number) {
    const a = smooth(0.15, 0.9, t) * (1 - smooth(this.tl.intro - 1.75, this.tl.intro - 0.95, t)); if (a <= 0) return;
    const u = smooth(0, this.tl.intro, t), size = this.s.title.length <= 5 ? 330 : 190, y = 985 - u * 26;
    this.text(c, this.s.title, 540, y, { font: SERIF, size, align: 'center', fill: this.gold(c, y, size, t + 1.2), alpha: a, max: 920 });
    this.text(c, this.s.subtitle.toUpperCase(), 540 + 6, y + 88, { font: SANS, size: 31, weight: 500, track: 11 + u * 5, align: 'center', alpha: a * smooth(0.45, 1.2, t), max: 900 });
  }

  /** Origin, destination and this leg's distance. The arriving city slides across to become the next origin. */
  private rail(c: C, t: number, ai: number) {
    const tl = this.tl, L = 92, Rr = 988, y = 1466, last = tl.legs.length - 1, swap = 0.34;
    const show = smooth(tl.intro - 0.55, tl.intro + 0.05, t) * (1 - smooth(tl.legs[last].end - 0.05, tl.legs[last].end + 0.5, t)); if (show <= 0) return;
    const name = (p: Place, x: number, al: 'left' | 'right', a: number) => this.text(c, p.name, x, y, { font: SERIF, size: 62, align: al, alpha: a * show, max: 424 });
    const body = (l: Leg, a: number, q: number) => {
      const r = l.route, col = css(r.color), hx = mix(L, Rr, q); a *= show; if (a <= 0) return;
      c.save(); c.globalAlpha *= a; c.lineCap = 'round'; c.lineWidth = 2; c.strokeStyle = 'rgba(244,241,234,.26)'; c.beginPath(); c.moveTo(Math.min(Rr, hx + 34), y + 46); c.lineTo(Rr, y + 46); if (hx + 34 < Rr) c.stroke();
      c.strokeStyle = col; c.lineWidth = 3.5; if (hx - 34 > L) { c.beginPath(); c.moveTo(L, y + 46); c.lineTo(hx - 34, y + 46); c.stroke(); }
      c.translate(clamp(hx, L + 22, Rr - 22), y + 46); this.glyph(c, r.trip.mode, col); c.restore();
      this.text(c, `${this.dist(r.km).toLocaleString('en-US')} ${this.unit}`, 540, y + 122, { font: SERIF, size: 48, align: 'center', alpha: a, fill: '#EBCB8B' });
      if (this.s.dates && r.trip.date) this.text(c, date(r.trip.date), L, y + 118, { font: SANS, size: 25, weight: 500, track: 5, alpha: a * 0.86 });
      this.text(c, BY[r.trip.mode].toUpperCase(), Rr, y + 118, { font: SANS, size: 25, weight: 500, track: 5, align: 'right', alpha: a * 0.86 });
    };
    const l = tl.legs[ai], prev = tl.legs[ai - 1], u = prev ? smoother((t - (prev.end - swap)) / (swap * 2)) : 1, next = tl.legs[ai + 1], v = next ? smoother((t - (l.end - swap)) / (swap * 2)) : 0;
    const change = (A: Leg, B: Leg, w: number) => {
      const same = key(A.route.trip.to) === key(B.route.trip.from);
      name(A.route.trip.from, L - 40 * w, 'left', 1 - smooth(0, 0.45, w));
      if (same) { const p = A.route.trip.to, full = this.measure(c, p.name), x = mix(Rr - full, L, w); name(p, x, 'left', 1); }
      else { name(A.route.trip.to, Rr, 'right', 1 - smooth(0, 0.5, w)); name(B.route.trip.from, L, 'left', smooth(0.5, 1, w)); }
      name(B.route.trip.to, Rr + 40 * (1 - w), 'right', smooth(0.5, 1, w)); body(A, 1 - smooth(0, 0.42, w), 1); body(B, smooth(0.58, 1, w), 0);
    };
    if (u < 1 && prev) change(prev, l, u); else if (v > 0) change(l, next, v);
    else { name(l.route.trip.from, L, 'left', 1); name(l.route.trip.to, Rr, 'right', 1); body(l, 1, legProgress(l, t)); }
  }
  private measure(c: C, s: string) { c.save(); c.globalAlpha = 0; const w = this.text(c, s, 0, -999, { font: SERIF, size: 62, max: 424, alpha: 0.01 }); c.restore(); return w; }

  private glyph(c: C, m: Mode, col: string) {
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 2.6; c.lineJoin = 'round'; c.beginPath();
    if (m === 'flight') { const p = [[21, 0], [15, -3], [4, -3.4], [-6, -18], [-10.5, -18], [-5, -3.4], [-14, -3], [-18.5, -8.5], [-22, -8.5], [-19.5, 0]]; p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); [...p].reverse().forEach(([x, y]) => c.lineTo(x, -y)); c.closePath(); c.fill(); }
    else if (m === 'car') { c.moveTo(-21, 7); c.lineTo(-21, -1); c.quadraticCurveTo(-20, -4, -13, -4.5); c.lineTo(-7, -12); c.lineTo(7, -12); c.lineTo(13, -4.5); c.quadraticCurveTo(21, -3.5, 21, 1); c.lineTo(21, 7); c.closePath(); c.fill(); for (const x of [-11, 11]) { c.beginPath(); c.arc(x, 8, 5.4, 0, 7); c.fillStyle = '#0a1019'; c.fill(); c.beginPath(); c.arc(x, 8, 3.6, 0, 7); c.fillStyle = col; c.fill(); } }
    else if (m === 'train') { c.moveTo(-22, 8); c.lineTo(-22, -9); c.lineTo(6, -9); c.quadraticCurveTo(20, -8, 23, 4); c.quadraticCurveTo(23, 8, 19, 8); c.closePath(); c.fill(); c.fillStyle = '#0a1019'; for (const x of [-17, -8, 1]) c.fillRect(x, -4.5, 5.5, 5); c.beginPath(); c.moveTo(-24, 13); c.lineTo(24, 13); c.stroke(); }
    else { c.moveTo(-21, 1); c.lineTo(22, 1); c.lineTo(16, 10); c.lineTo(-16, 10); c.closePath(); c.fill(); c.fillRect(-12, -6, 21, 5); c.fillRect(-6, -13, 8, 6); c.beginPath(); c.moveTo(-23, 15); for (let i = 0; i < 4; i++) c.quadraticCurveTo(-17.5 + i * 11.5, 10.5 + (i % 2) * 7, -11.5 + i * 11.5, 15); c.stroke(); }
  }

  private places(c: C, t: number, ai: number, q: number, pr: (v: ArrayLike<number>) => { x: number; y: number; visible: number }, f: number, center: [number, number, number]) {
    const tl = this.tl, seen = new Map<string, { p: Place; v: [number, number, number]; col: string; hit: number }>(), fin = smooth(0, 1.2, f);
    tl.legs.slice(0, ai + 1).forEach((l) => {
      const { from, to } = l.route.trip; if (!seen.has(key(from))) seen.set(key(from), { p: from, v: this.vec(from), col: css(l.route.color), hit: l.t0 });
      if (t >= l.t1 - 0.05) seen.set(key(to), { p: to, v: this.vec(to), col: css(l.route.color), hit: l.t1 });
    });
    const on = smooth(tl.intro - 0.9, tl.intro - 0.2, t);
    for (const { v, col, hit } of seen.values()) {
      const s = pr(v); if (!s.visible) continue; const age = t - hit, r = mix(6.5, 5, fin);
      const lit = on * s.visible * (1 - 0.82 * (1 - fin) * Math.max(smooth(440, 385, s.y), smooth(1390, 1440, s.y))); // dots, like lines, step back behind the type
      c.save(); c.globalAlpha = lit; const pulse = clamp(age / 1.15);
      if (pulse > 0 && pulse < 1) { c.beginPath(); c.arc(s.x, s.y, 8 + 62 * outExpo(pulse), 0, 7); c.strokeStyle = col; c.lineWidth = 3 * (1 - pulse); c.globalAlpha *= 1 - pulse; c.stroke(); c.globalAlpha = lit; }
      c.shadowColor = 'rgba(0,0,0,.6)'; c.shadowBlur = 8; c.beginPath(); c.arc(s.x, s.y, r, 0, 7); c.fillStyle = '#FFFDF7'; c.fill(); c.shadowBlur = 0; c.lineWidth = 2.4; c.strokeStyle = col; c.beginPath(); c.arc(s.x, s.y, r + 3.4, 0, 7); c.stroke(); c.restore();
    }
    const l = tl.legs[ai], next = tl.legs[ai + 1];
    if (q > 0 && q < 1) { // travelling light
      const s = pr(at(l.route, q)); if (s.visible) { const a = smooth(0, 0.04, q) * (1 - smooth(0.985, 1, q)) * s.visible; c.save(); c.globalAlpha = a; const g = c.createRadialGradient(s.x, s.y, 0, s.x, s.y, 40); g.addColorStop(0, 'rgba(255,255,255,.95)'); g.addColorStop(0.16, css(l.route.color, 0.75)); g.addColorStop(0.45, css(l.route.color, 0.2)); g.addColorStop(1, css(l.route.color, 0)); c.fillStyle = g; c.beginPath(); c.arc(s.x, s.y, 40, 0, 7); c.fill(); c.beginPath(); c.arc(s.x, s.y, 6.5, 0, 7); c.fillStyle = '#fff'; c.fill(); c.restore(); }
    }
    if (!this.s.labels || f > 0.4) return;
    // a label sits on whichever side of its dot the routes don't use
    const side = (i: number) => { // junction i: end of leg i-1, start of leg i
      const pull = (r: Leg['route'] | undefined, end: boolean) => { if (!r) return 0; const o = at(r, end ? 1 : 0, r.ground), q = at(r, end ? 0.82 : 0.18, r.ground), d = Math.hypot(q[0] - o[0], q[1] - o[1], q[2] - o[2]); return (q[1] - o[1]) / (d || 1); };
      return pull(tl.legs[i - 1]?.route, true) + pull(tl.legs[i]?.route, false) * 0.9 > 0.12 ? 1 : -1;
    };
    const label = (p: Place, a: number, below: number) => {
      const s = pr(this.vec(p)), edge = smooth(-10, 60, Math.min(s.x, 1080 - s.x)) * smooth(410, 480, s.y) * smooth(1385, 1330, s.y); if (a * s.visible * edge < 0.01) return;
      this.text(c, p.name.toUpperCase(), clamp(s.x + 2, 150, 930), s.y + (below > 0 ? 56 : -32), { font: SANS, size: 29, weight: 600, track: 5, align: 'center', alpha: a * s.visible * edge * on, shadow: 1.1, pool: 0.34, max: 420 });
    };
    const a0 = pr(this.vec(l.route.trip.from)), a1 = pr(this.vec(l.route.trip.to)), apart = smooth(70, 130, Math.hypot(a0.x - a1.x, a0.y - a1.y));
    const chained = next && key(next.route.trip.from) === key(l.route.trip.to), arrive = smooth(0.3, 0.5, q);
    label(l.route.trip.from, (1 - smooth(0.62, 0.85, q)) * mix(1, apart, arrive) * (1 - fin), side(ai));
    label(l.route.trip.to, arrive * (1 - fin) * (chained || !next ? 1 : 1 - smooth(l.end - 0.3, l.end, t)), side(ai + 1));
  }

  /** The whole year on one globe, ringed by how far it reached around the Earth. */
  private finale(c: C, f: number, t: number, pr: (v: ArrayLike<number>) => { x: number; y: number; visible: number }, center: [number, number, number], P: Projector) {
    const tl = this.tl, laps = tl.km / EQUATOR, sweep = smoother((f - 2.1) / 2.7), a = smooth(1.5, 2.3, f);
    const o = pr(center), d = Math.hypot(...P.eye), rad = ((960 / Math.tan((FOV * Math.PI) / 360)) * 1) * Math.tan(Math.asin(1 / d));
    if (tl.globeFinale && a > 0) {
      const base = rad + 34; c.save(); c.globalAlpha = a; c.lineCap = 'round';
      c.beginPath(); c.arc(o.x, o.y, base, 0, 7); c.strokeStyle = 'rgba(236,205,143,.2)'; c.lineWidth = 1.6; c.stroke();
      for (let i = 0; i < 60; i++) { const g = (i / 60) * Math.PI * 2 - Math.PI / 2, l = i % 15 ? 6 : 15; c.beginPath(); c.moveTo(o.x + Math.cos(g) * (base + 7), o.y + Math.sin(g) * (base + 7)); c.lineTo(o.x + Math.cos(g) * (base + 7 + l), o.y + Math.sin(g) * (base + 7 + l)); c.strokeStyle = `rgba(236,205,143,${i % 15 ? 0.26 : 0.7})`; c.lineWidth = 1.6; c.stroke(); }
      const done = laps * sweep, frac = done % 1, full = Math.floor(done), th = (frac || (done ? 1 : 0)) * Math.PI * 2;
      const grad = c.createConicGradient(-Math.PI / 2, o.x, o.y); grad.addColorStop(0, '#B98A47'); grad.addColorStop(0.5, '#E9C47C'); grad.addColorStop(1, '#FFF0CB'); c.strokeStyle = grad; c.lineWidth = 5.5; c.shadowColor = 'rgba(240,196,112,.65)'; c.shadowBlur = 16 * (c.getTransform().a || 1);
      if (full > 0) { c.beginPath(); c.arc(o.x, o.y, base, 0, Math.PI * 2); c.stroke(); }
      if (done > 0 && frac > 0) { const rr = base - (full > 0 ? 11 : 0); c.beginPath(); c.arc(o.x, o.y, rr, -Math.PI / 2, -Math.PI / 2 + th); c.stroke(); c.fillStyle = '#FFF8E4'; c.beginPath(); c.arc(o.x + Math.sin(th) * rr, o.y - Math.cos(th) * rr, 7.5, 0, 7); c.fill(); }
      c.restore();
    } else if (a > 0) { // regional networks: the same measure laid flat
      const y = 1352, L = 140, w = 800; c.save(); c.globalAlpha = a; c.lineCap = 'round'; c.lineWidth = 1.6; c.strokeStyle = 'rgba(236,205,143,.35)'; c.beginPath(); c.moveTo(L, y); c.lineTo(L + w, y); c.stroke(); for (let i = 0; i <= 20; i++) { c.beginPath(); c.moveTo(L + (w * i) / 20, y - 9); c.lineTo(L + (w * i) / 20, y - 9 - (i % 5 ? 6 : 14)); c.stroke(); } c.strokeStyle = '#F0CB85'; c.lineWidth = 6; c.beginPath(); c.moveTo(L, y); c.lineTo(L + Math.max(1, w * Math.min(1, laps * sweep)), y); c.stroke(); c.restore();
    }
    const v = laps * sweep, e = smooth(2.1, 2.9, f), y0 = 1476 + (1 - e) * 22;
    const big = laps >= 1 ? `${v.toFixed(2)}×` : laps >= 0.1 ? `${Math.round(v * 100)}%` : `${(v * 100).toFixed(1)}%`;
    this.text(c, big, 540, y0, { font: SERIF, size: 104, align: 'center', tab: true, fill: this.gold(c, y0, 104, t), alpha: e });
    this.text(c, laps >= 1 ? 'AROUND THE EARTH' : 'OF THE WAY AROUND THE EARTH', 545, y0 + 50, { font: SANS, size: 24, weight: 500, track: 8, align: 'center', fill: '#E3C485', alpha: e * 0.9 });
    [[tl.unique, tl.unique === 1 ? 'Destination' : 'Destinations'], [tl.legs.length, tl.legs.length === 1 ? 'Trip' : 'Trips'], [tl.countries, tl.countries === 1 ? 'Country' : 'Countries']].forEach(([n, lab], i) => {
      const g = smooth(2.8 + i * 0.16, 3.6 + i * 0.16, f), x = [212, 540, 868][i], y = 1652 + (1 - g) * 22;
      this.text(c, String(n), x, y, { font: SERIF, size: 78, align: 'center', alpha: g }); this.text(c, String(lab).toUpperCase(), x + 2, y + 42, { font: SANS, size: 21, weight: 500, track: 5, align: 'center', alpha: g * 0.8 });
    });
    if (this.s.credits !== false) this.text(c, 'Contains modified Copernicus Sentinel data 2021, ESA WorldCover  ·  © OpenStreetMap contributors', 540, 1786, { font: SANS, size: 17, weight: 400, track: 0.6, align: 'center', alpha: 0.5 * smooth(3.6, 4.4, f), shadow: 0 });
    if (!this.s.labels) return;
    if (!this.finaleLabels || f < 2.1) this.finaleLabels = f > 2.1 ? this.layout(c, pr, center) : null;
    if (this.finaleLabels) { const g = smooth(2.2, 3.1, f); for (const l of this.finaleLabels) { const s = pr(toVec(l.p.lat, l.p.lon)); this.text(c, l.p.name, s.x + l.dx, s.y + l.dy, { font: SANS, size: 23, weight: 600, track: 0.6, align: l.align as 'left', alpha: g * s.visible * smooth(0.12, 0.3, dot(toVec(l.p.lat, l.p.lon), norm(P.eye))), shadow: 1.4 }); } }
  }

  /** Greedy, once per finale: most travelled places first, four candidate positions, no overlaps. */
  private layout(c: C, pr: (v: ArrayLike<number>) => { x: number; y: number; visible: number }, center: [number, number, number]) {
    const n = new Map<string, { p: Place; c: number }>(); for (const l of this.tl.legs) for (const p of [l.route.trip.from, l.route.trip.to]) { const e = n.get(key(p)) ?? { p, c: 0 }; e.c++; n.set(key(p), e); }
    const boxes = [...n.values()].map(({ p }) => { const s = pr(toVec(p.lat, p.lon)); return [s.x - 13, s.y - 13, s.x + 13, s.y + 13]; }), out: { p: Place; dx: number; dy: number; align: CanvasTextAlign }[] = [];
    const rank = [...n.values()].sort((a, b) => b.c - a.c || angle(toVec(b.p.lat, b.p.lon), center) - angle(toVec(a.p.lat, a.p.lon), center));
    c.save(); c.font = `600 23px ${SANS}`;
    for (const { p } of rank) {
      const s = pr(toVec(p.lat, p.lon)); if (!s.visible) continue; const w = c.measureText(p.name).width + p.name.length * 0.6;
      for (const [dx, dy, align] of [[17, 8, 'left'], [-17, 8, 'right'], [0, -20, 'center'], [0, 36, 'center']] as [number, number, CanvasTextAlign][]) {
        const x = s.x + dx - (align === 'right' ? w : align === 'center' ? w / 2 : 0), b = [x - 5, s.y + dy - 21, x + w + 5, s.y + dy + 7];
        if (b[0] < 30 || b[2] > 1050 || boxes.some((o, i) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1])) continue;
        boxes.push(b); out.push({ p, dx, dy, align }); break;
      }
    }
    c.restore(); return out;
  }
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
export const date = (iso: string) => { const m = iso.match(/^\d{4}-(\d\d)(?:-(\d\d))?/); return m ? `${m[2] ? +m[2] + ' ' : ''}${MONTHS[+m[1] - 1]}` : iso; };
