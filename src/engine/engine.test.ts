import { readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { describe, expect, test } from 'vitest';
import { Gazetteer } from '../data/places'; import { sampleTrips } from '../data/sample'; import { parseFile } from '../ui/store';
import { angle, haversine, norm, toLatLon, toVec } from './geo'; import { at, flightRoute, lanes, surfaceRoute } from './paths'; import { Router } from './router'; import { buildTimeline, legProgress } from './timeline'; import { DEFAULTS, Trip } from './types';

const pub = new URL('../../public/', import.meta.url), router = new Router(async (p) => { const b = readFileSync(new URL(p, pub)); return p.endsWith('.bin') ? gunzipSync(b) : b; }), g = new Gazetteer(JSON.parse(readFileSync(new URL('places.json', pub), 'utf8')));
const find = (q: string) => g.search(q)[0], trip = (a: string, b: string, mode: Trip['mode']): Trip => ({ id: a + b, from: find(a), to: find(b), mode });
const surface = async (a: string, b: string, m: Trip['mode']) => { const t = trip(a, b, m), r = await router.route([t.from.lat, t.from.lon], [t.to.lat, t.to.lon], m); return { ...surfaceRoute(t, r.line, r.precise, r.km), line: r.line }; };

describe('distances', () => {
  test('great circle: Delhi to London is about 6,710 km', () => expect(haversine(28.6519, 77.2315, 51.5085, -0.1257)).toBeCloseTo(6710, -2));
  test('a flight reports its true great-circle length, not the drawn arc', () => { const r = flightRoute(trip('Delhi', 'Tokyo', 'flight')); expect(r.km).toBeCloseTo(angle(toVec(r.trip.from.lat, r.trip.from.lon), toVec(r.trip.to.lat, r.trip.to.lon)) * 6371.0088, 6); });
  test.each([['Delhi', 'Jaipur, India', 'car', 270, 290], ['Leh', 'Manali', 'car', 370, 480], ['Manali', 'Delhi', 'car', 490, 560], ['Jaipur', 'Udaipur', 'train', 400, 460], ['Mumbai', 'Goa, India', 'train', 540, 780], ['Paris, FR', 'London, GB', 'train', 440, 510], ['Tokyo', 'Osaka', 'train', 495, 560], ['Athens, GR', 'Santorini', 'ferry', 220, 280], ['Los Angeles', 'New York', 'car', 4350, 4650]] as const)('%s to %s by %s', async (a, b, m, lo, hi) => { const r = await surface(a, b, m); expect(r.precise).toBe(true); expect(r.km).toBeGreaterThan(lo); expect(r.km).toBeLessThan(hi); }, 30000);
});
describe('routes', () => {
  test('ferries without a mapped line go around land', async () => { const r = await router.route([18.93, 72.83], [9.97, 76.24], 'ferry'); expect(r.precise).toBe(true); expect(Math.min(...r.line.slice(1, -1).map((p) => p[1]))).toBeGreaterThan(68); });
  test('unroutable pairs fall back to a direct line and say so', async () => { const r = await router.route([28.65, 77.23], [-33.87, 151.21], 'car'); expect(r.precise).toBe(false); expect(r.line).toHaveLength(2); }, 20000);
  test('repeats of a flight fan out without changing its distance; the sample year has none', () => {
    const f = trip('Delhi', 'Tokyo', 'flight'), b = trip('Tokyo', 'Delhi', 'flight'), l = lanes([f, b, f, b, f]);
    expect(l[0]).toBe(1); expect(l[1]).toBe(1); expect(l[2]).toBeGreaterThan(1); expect(l[4]).toBeGreaterThan(l[2]); expect(Math.max(...lanes(Array(40).fill(f)))).toBeLessThanOrEqual(4.001);
    const one = flightRoute(f, 1, l[0]), two = flightRoute(f, 1, l[2]); expect(two.km).toBe(one.km);
    expect(angle(norm(at(one, 0.5, one.ground)), norm(at(two, 0.5, two.ground)))).toBeGreaterThan(0.01);
    expect(new Set(lanes(sampleTrips()))).toEqual(new Set([1]));
  });
  test('arcs start and end on the ground, across the antimeridian too', () => { for (const [a, b] of [['Tokyo', 'San Francisco'], ['Delhi', 'Leh']]) { const r = flightRoute(trip(a, b, 'flight')); for (const [p, q] of [[0, r.trip.from], [1, r.trip.to]] as const) { const v = at(r, p); expect(Math.hypot(...v)).toBeCloseTo(1, 6); const [la, lo] = toLatLon(v); expect(la).toBeCloseTo(q.lat, 4); expect(lo).toBeCloseTo(q.lon, 4); } expect(Math.hypot(...at(r, 0.5))).toBeGreaterThan(1.005); } });
});
describe('film', () => {
  const routes = sampleTrips().map((t) => (t.mode === 'flight' ? flightRoute(t) : surfaceRoute(t, [[t.from.lat, t.from.lon], [t.to.lat, t.to.lon]], false)));
  test('camera has no jumps: speed and acceleration stay bounded', () => {
    const tl = buildTimeline(routes, DEFAULTS), dt = 1 / 60; let p = tl.camera(0), v = 0, worst = 0;
    for (let t = dt; t < tl.duration; t += dt) { const c = tl.camera(t), px = angle(norm(toVec(c.lat, c.lon)), norm(toVec(p.lat, p.lon))) * (512 * 2 ** (c.zoom - Math.log2(Math.cos((c.lat * Math.PI) / 180)))) / (2 * Math.PI); worst = Math.max(worst, Math.abs(px - v)); v = px; expect(Math.abs(c.zoom - p.zoom)).toBeLessThan(0.12); expect(Math.abs(c.pitch - p.pitch)).toBeLessThan(1.5); p = c; }
    expect(worst).toBeLessThan(1.6);
  });
  test('the counter only ever climbs and ends on the exact total', () => { const tl = buildTimeline(routes, DEFAULTS); let last = 0; for (let t = 0; t < tl.duration; t += 0.05) { const l = tl.legs.find((x) => t < x.end) ?? tl.legs.at(-1)!, km = l.km0 + l.route.km * legProgress(l, t); expect(km).toBeGreaterThanOrEqual(last - 1e-9); last = km; } expect(last).toBeCloseTo(tl.km, 6); });
  test.each([30, 45, 60, 90])('length %i s is honoured', (n) => expect(buildTimeline(routes, { ...DEFAULTS, length: n }).duration).toBeCloseTo(n, 0));
  test('home is not counted as a destination', () => expect(buildTimeline(routes, DEFAULTS).unique).toBe(15));
  test('one short trip still makes a film', () => { const tl = buildTimeline(routes.slice(0, 1), DEFAULTS); expect(tl.globeFinale).toBe(false); expect(Number.isFinite(tl.camera(tl.duration).zoom)).toBe(true); });
});
describe('places and files', () => {
  test.each([['leh', 'Leh', 'IN'], ['JFK', 'New York', 'US'], ['santorini', 'Santorini', 'GR'], ['goa', 'Goa', 'IN'], ['paris', 'Paris', 'FR'], ['paris, texas', 'Paris', 'US'], ['sao paulo', 'São Paulo', 'BR'], ['dubai', 'Dubai', 'AE'], ['london', 'London', 'GB'], ['geneva', 'Geneva', 'CH'], ['bangalore', 'Bangalore', 'IN'], ['kochi', 'Kochi', 'IN'], ['cologne', 'Cologne', 'DE']])('"%s" finds %s', (q, n, c) => expect(find(q)).toMatchObject({ name: n, country: c }));
  test('coordinates work as a search', () => expect(find('27.98, 86.92')).toMatchObject({ lat: 27.98, lon: 86.92 }));
  test('bad files are refused with a reason', () => { expect(() => parseFile('{"trips":[{"from":{"name":"x","lat":999,"lon":0}}]}')).toThrow(/valid place/); expect(() => parseFile('{}')).toThrow(/no trips/); });
});

describe('hosted tiles', async () => {
  // @ts-expect-error plain JavaScript shared with the server
  const { parse, satellite } = await import('../../server/satellite.mjs');
  test('only real, canonically spelled close-up tiles are ever built', () => {
    expect(parse('/tiles/sat/9/365/213.webp')).toEqual([9, 365, 213]);
    for (const bad of ['/tiles/sat/6/1/1.webp', '/tiles/sat/14/1/1.webp', '/tiles/sat/9/512/1.webp', '/tiles/sat/9/1/512.webp', '/tiles/sat/09/365/213.webp', '/tiles/sat/9/0365/213.webp', '/tiles/sat/9/365/213.webp?a=1', '/tiles/sat/9/365/213', '/', '']) expect(parse(bad), bad).toBeNull();
  });
  test('a miss is a 404', async () => { expect((await satellite('/nope')).status).toBe(404); });
});
