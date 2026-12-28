import type { Look, Mode, PaletteId } from './types';
export type RGB = [number, number, number];
export const hex = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
export const css = (c: RGB, a = 1) => `rgba(${c.map((v) => Math.round(v * 255)).join(',')},${a})`;

// Ordered so neighbours in the journey never sit next to each other in hue.
export const PALETTES: Record<Exclude<PaletteId, 'bymode'>, { name: string; colors: string[] }> = {
  spectrum: { name: 'Spectrum', colors: ['#FF7A66', '#59C9F2', '#FFC24D', '#B794FF', '#6EE0A6', '#FF86BC', '#7FA8FF', '#F2E36B', '#4FDDD0', '#FF9D57'] },
  sunset: { name: 'Sunset', colors: ['#FFB25E', '#FF6B6B', '#FFD98A', '#E86AA6', '#FF8F5A', '#C77DFF', '#FFC1A1'] },
  glacier: { name: 'Glacier', colors: ['#8FE3FF', '#5AA9FF', '#C8F4F0', '#7FD6C2', '#A9B8FF', '#4CC9E0', '#E3F1FF'] },
  gilt: { name: 'Gilt', colors: ['#F2CF7E', '#E3A857', '#FFF0C4', '#D08E4A', '#F7DDA0'] },
};
export const MODE_COLORS: Record<Mode, string> = { flight: '#FFC24D', car: '#FF7A66', train: '#B794FF', ferry: '#4FDDD0' };
export const routeColor = (p: PaletteId, i: number, m: Mode) => hex(p === 'bymode' ? MODE_COLORS[m] : PALETTES[p].colors[i % PALETTES[p].colors.length]);

export interface Grade { name: string; exposure: number; contrast: number; sat: number; shadow: RGB; light: RGB; air: RGB }
export const LOOKS: Record<Look, Grade> = {
  midnight: { name: 'Midnight', exposure: 0.9, contrast: 1.44, sat: 1.02, shadow: [0.006, 0.014, 0.028], light: [1.04, 0.985, 0.9], air: [0.3, 0.55, 0.9] },
  ember: { name: 'Ember', exposure: 0.62, contrast: 1.38, sat: 0.78, shadow: [0.026, 0.012, 0.012], light: [1.22, 0.95, 0.68], air: [0.95, 0.55, 0.3] },
  verdant: { name: 'Daylight', exposure: 1.0, contrast: 1.12, sat: 1.05, shadow: [0.004, 0.01, 0.018], light: [1, 1, 1], air: [0.38, 0.62, 0.95] },
  mono: { name: 'Silver', exposure: 0.64, contrast: 1.45, sat: 0.06, shadow: [0.014, 0.018, 0.026], light: [0.98, 1.0, 1.04], air: [0.6, 0.7, 0.82] },
};
