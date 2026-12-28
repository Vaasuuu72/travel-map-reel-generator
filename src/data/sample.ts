import type { Mode, Place, Trip } from '../engine/types';
const P: Record<string, Place> = {
  DEL: { name: 'Delhi', region: 'Delhi', country: 'IN', lat: 28.6519, lon: 77.2315 }, JAI: { name: 'Jaipur', region: 'Rajasthan', country: 'IN', lat: 26.9196, lon: 75.7878 },
  UDR: { name: 'Udaipur', region: 'Rajasthan', country: 'IN', lat: 24.5787, lon: 73.6863 }, BOM: { name: 'Mumbai', region: 'Maharashtra', country: 'IN', lat: 19.0728, lon: 72.8826 },
  GOA: { name: 'Goa', region: 'India', country: 'IN', lat: 15.2736, lon: 73.9581 }, IXL: { name: 'Leh', region: 'Ladakh', country: 'IN', lat: 34.1642, lon: 77.5848 },
  KUU: { name: 'Manali', region: 'Himachal Pradesh', country: 'IN', lat: 32.2432, lon: 77.1892 }, DXB: { name: 'Dubai', region: 'Dubai', country: 'AE', lat: 25.1972, lon: 55.2744 },
  ATH: { name: 'Athens', region: 'Attica', country: 'GR', lat: 37.9795, lon: 23.7162 }, JTR: { name: 'Santorini', region: 'South Aegean', country: 'GR', lat: 36.4166, lon: 25.4324 },
  PAR: { name: 'Paris', region: 'Île-de-France', country: 'FR', lat: 48.8534, lon: 2.3488 }, LON: { name: 'London', region: 'England', country: 'GB', lat: 51.5085, lon: -0.1257 },
  SIN: { name: 'Singapore', region: 'Singapore', country: 'SG', lat: 1.2897, lon: 103.8501 }, DPS: { name: 'Bali', region: 'Indonesia', country: 'ID', lat: -8.65, lon: 115.2167 },
  TYO: { name: 'Tokyo', region: 'Tokyo', country: 'JP', lat: 35.6895, lon: 139.6917 }, OSA: { name: 'Osaka', region: 'Osaka', country: 'JP', lat: 34.6937, lon: 135.5022 },
};
const T: [string, string, Mode, string, boolean?][] = [
  ['DEL', 'JAI', 'car', '2026-01-16'], ['JAI', 'UDR', 'train', '2026-01-19'], ['UDR', 'BOM', 'flight', '2026-01-24'], ['BOM', 'GOA', 'train', '2026-02-13'], ['GOA', 'DEL', 'flight', '2026-02-18'],
  ['DEL', 'IXL', 'flight', '2026-05-29', true], ['IXL', 'KUU', 'car', '2026-06-03'], ['KUU', 'DEL', 'car', '2026-06-07'],
  ['DEL', 'DXB', 'flight', '2026-08-21'], ['DXB', 'ATH', 'flight', '2026-08-25'], ['ATH', 'JTR', 'ferry', '2026-08-28', true], ['JTR', 'PAR', 'flight', '2026-09-02'], ['PAR', 'LON', 'train', '2026-09-06'], ['LON', 'DEL', 'flight', '2026-09-11'],
  ['DEL', 'SIN', 'flight', '2026-11-13'], ['SIN', 'DPS', 'flight', '2026-11-17', true], ['DPS', 'TYO', 'flight', '2026-11-24'], ['TYO', 'OSA', 'train', '2026-11-29'], ['OSA', 'DEL', 'flight', '2026-12-04'],
];
export const sampleTrips = (): Trip[] => T.map(([a, b, mode, date, linger], i) => ({ id: `s${i}`, from: { ...P[a] }, to: { ...P[b] }, mode, date, linger }));
