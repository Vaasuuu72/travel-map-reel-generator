export type Mode = 'flight' | 'car' | 'train' | 'ferry';
export interface Place { name: string; region?: string; country: string; lat: number; lon: number; code?: string }
export interface Trip { id: string; from: Place; to: Place; mode: Mode; date?: string; linger?: boolean }

export type Look = 'midnight' | 'ember' | 'verdant' | 'mono';
export type PaletteId = 'spectrum' | 'sunset' | 'glacier' | 'gilt' | 'bymode';
export type Units = 'km' | 'mi';
export interface Settings {
  title: string; subtitle: string; units: Units; look: Look; palette: PaletteId;
  /** Seconds; 0 = paced automatically from the trips. */
  length: number;
  tilt: number;          // 0..1 camera pitch
  closeness: number;     // -1..1 how near the camera gets
  lineWeight: number;    // px at 1080 wide
  arcHeight: number;     // 0..1.6 multiplier
  relief: boolean;       // true 3D terrain
  labels: boolean; dates: boolean; intro: boolean; credits: boolean; motionBlur: boolean;
}
export const DEFAULTS: Settings = {
  title: '2026', subtitle: 'A year in motion', units: 'km', look: 'midnight', palette: 'spectrum', length: 0,
  tilt: 0.75, closeness: 0, lineWeight: 3, arcHeight: 1, relief: true, labels: true, dates: true, intro: true, credits: true, motionBlur: true,
};

/** A route ready to draw. `pts` are unit-sphere positions, xyz interleaved. */
export interface Route {
  trip: Trip; pts: Float64Array; ground: Float64Array; cum: Float64Array; n: number;
  km: number; precise: boolean; color: [number, number, number];
}
