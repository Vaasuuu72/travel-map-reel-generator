import type { Place } from '../engine/types';
interface Raw { cc: string[]; ad: string[]; n: string; c: number[]; a: number[]; la: number[]; lo: number[]; p: number[]; i: Record<string, string> }
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[-,/]/g, ' ').replace(/\s+/g, ' ').trim();
const regions = typeof Intl !== 'undefined' ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export const countryName = (cc: string) => { try { return regions?.of(cc) ?? cc; } catch { return cc; } };

/** 113,000 towns and airports, searched on the device: nothing typed here goes over the network. */
export class Gazetteer {
  private names: string[]; private keys: string[]; private iata = new Map<string, number>();
  constructor(private r: Raw) { this.names = r.n.split('\n'); this.keys = this.names.map(fold); for (const [k, v] of Object.entries(r.i)) this.iata.set(v.toLowerCase(), +k); }
  get(i: number): Place { const r = this.r, code = r.i[i]; return { name: code ? r.ad[r.a[i]] || this.names[i] : this.names[i], region: code ? this.names[i] : r.ad[r.a[i]] || undefined, country: r.cc[r.c[i]], lat: r.la[i] / 1e3, lon: r.lo[i] / 1e3, code }; }
  search(text: string, limit = 7): Place[] {
    const ll = text.match(/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[, ]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/);
    if (ll && Math.abs(+ll[1]) <= 90 && Math.abs(+ll[2]) <= 180) return [{ name: 'Pinned point', region: `${ll[1]}, ${ll[2]}`, country: '', lat: +ll[1], lon: +ll[2] }];
    const [head, ...rest] = text.split(','), q = fold(head), hint = fold(rest.join(' ')); if (!q) return [];
    const hits: [number, number][] = [], r = this.r;
    const ok = (i: number) => !hint || fold(`${r.ad[r.a[i]]} ${countryName(r.cc[r.c[i]])} ${r.cc[r.c[i]]}`).includes(hint);
    for (let i = 0; i < this.keys.length; i++) {
      const k = this.keys[i], at = k.indexOf(q); if (at < 0) continue;
      const word = at === 0 || k[at - 1] === ' '; if (!word || !ok(i)) continue;
      hits.push([r.p[i] + (k === q ? 24 : at === 0 ? 8 : 0) - (r.i[i] ? 14 : 0) - (k.length - q.length) * 0.35, i]);
    }
    const code = q.length === 3 ? this.iata.get(q) : undefined; if (code !== undefined && ok(code)) hits.push([hits.some(([, i]) => this.keys[i] === q && !r.i[i] && r.p[i] >= 45) ? 40 : 999, code]); // a real town called that comes first
    hits.sort((a, b) => b[0] - a[0]); const seen = new Set<number>(), out: Place[] = [];
    for (const [, i] of hits) { if (seen.has(i)) continue; seen.add(i); const p = this.get(i); if (out.some((o) => o.name === p.name && o.country === p.country && !o.code === !p.code && Math.hypot(o.lat - p.lat, o.lon - p.lon) < 0.12)) continue; out.push(p); if (out.length >= limit) break; }
    return out;
  }
}
