import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sampleTrips } from '../data/sample';
import { haversine } from '../engine/geo';
import { DEFAULTS, Mode, Place, Settings, Trip } from '../engine/types';

export const same = (a?: Place, b?: Place) => !!a && !!b && Math.abs(a.lat - b.lat) < 1e-3 && Math.abs(a.lon - b.lon) < 1e-3;
const uid = () => Math.random().toString(36).slice(2, 10);
export const guessMode = (a: Place, b: Place): Mode => (haversine(a.lat, a.lon, b.lat, b.lon) > 450 ? 'flight' : 'car');
/** After a change of order or a removal, re-link each trip to where the previous one ended. */
const chain = (t: Trip[]) => t.map((x, i) => (i && !same(x.from, t[i - 1].to) ? { ...x, from: t[i - 1].to } : x)).filter((x) => !same(x.from, x.to));

interface State {
  start: Place | null; trips: Trip[]; settings: Settings; undo: { start: Place | null; trips: Trip[] } | null;
  begin(p: Place): void; add(p: Place): void; patch(id: string, d: Partial<Trip>): void; setTo(id: string, p: Place): void; setFrom(id: string, p: Place): void;
  remove(id: string): void; move(id: string, to: number): void; sortByDate(): void; clear(): void; sample(): void; restore(): void; set(d: Partial<Settings>): void; open(d: { trips: Trip[]; settings?: Partial<Settings> }): void;
}
export const useStore = create<State>()(persist((set, get) => {
  const keep = () => ({ undo: { start: get().start, trips: get().trips } });
  return {
    start: null, trips: sampleTrips(), settings: DEFAULTS, undo: null,
    begin: (p) => set({ start: p }),
    add: (p) => { const { trips, start } = get(), from = trips.at(-1)?.to ?? start; if (!from || same(from, p)) return; set({ trips: [...trips, { id: uid(), from, to: p, mode: guessMode(from, p), date: trips.at(-1)?.date }] }); },
    patch: (id, d) => set({ trips: get().trips.map((t) => (t.id === id ? { ...t, ...d } : t)) }),
    setTo: (id, p) => { const t = get().trips, i = t.findIndex((x) => x.id === id); if (same(t[i].from, p)) return; set({ trips: t.map((x, j) => (j === i ? { ...x, to: p } : j === i + 1 && same(x.from, t[i].to) ? { ...x, from: p } : x)).filter((x) => !same(x.from, x.to)) }); },
    setFrom: (id, p) => set({ trips: get().trips.map((x) => (x.id === id && !same(x.to, p) ? { ...x, from: p } : x)) }),
    remove: (id) => { const t = get().trips, i = t.findIndex((x) => x.id === id); if (i < 0) return; const linked = t[i + 1] && same(t[i + 1].from, t[i].to); set({ ...keep(), start: t.length === 1 ? t[0].from : get().start, trips: t.filter((_, j) => j !== i).map((x, j) => (linked && j === i ? { ...x, from: t[i].from } : x)).filter((x) => !same(x.from, x.to)) }); },
    move: (id, to) => { const t = [...get().trips], i = t.findIndex((x) => x.id === id); if (i < 0 || to < 0 || to >= t.length || to === i) return; const origin = t[0].from, [x] = t.splice(i, 1); t.splice(to, 0, x); t[0] = { ...t[0], from: origin }; set({ ...keep(), trips: chain(t) }); },
    sortByDate: () => { const t = [...get().trips], origin = t[0].from; t.sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999')); t[0] = { ...t[0], from: origin }; set({ ...keep(), trips: chain(t) }); },
    clear: () => set({ ...keep(), trips: [], start: null }), sample: () => set({ ...keep(), trips: sampleTrips(), start: null }),
    restore: () => { const u = get().undo; if (u) set({ ...u, undo: null }); }, set: (d) => set({ settings: { ...get().settings, ...d } }),
    open: (d) => set({ ...keep(), trips: d.trips, settings: { ...DEFAULTS, ...d.settings } }),
  };
}, { name: 'great-circle', version: 1, partialize: ({ trips, settings, start }) => ({ trips, settings, start }), merge: (p: any, c) => ({ ...c, ...p, settings: { ...DEFAULTS, ...p?.settings } }) }));

/** Validates a file someone opens, so a bad one can't wedge the app. */
export function parseFile(text: string): { trips: Trip[]; settings?: Partial<Settings> } {
  const d = JSON.parse(text), place = (p: any): Place => { if (!p || typeof p.name !== 'string' || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) throw new Error('A trip has no valid place.'); return { name: p.name.slice(0, 60), region: p.region && String(p.region).slice(0, 80), country: String(p.country ?? '').slice(0, 2), lat: p.lat, lon: p.lon }; };
  if (!Array.isArray(d?.trips)) throw new Error('This file has no trips in it.');
  const s: any = {}; for (const [k, v] of Object.entries(DEFAULTS)) if (d.settings && typeof d.settings[k] === typeof v) s[k] = d.settings[k];
  return { trips: d.trips.slice(0, 400).map((t: any) => ({ id: uid(), from: place(t.from), to: place(t.to), mode: ['flight', 'car', 'train', 'ferry'].includes(t.mode) ? t.mode : 'flight', date: /^\d{4}-\d\d-\d\d$/.test(t.date) ? t.date : undefined, linger: !!t.linger })), settings: s };
}
