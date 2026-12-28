/** Where elevation tiles come from: this server's cache, or straight from the public bucket when hosted. */
export const DEM_TILES: string = import.meta.env?.VITE_DEM_TILES || '/tiles/dem';

/** Point elevations from the same tiles the 3D terrain uses, so routes sit on the ground they cross. */
export class Dem {
  private tiles = new Map<string, Promise<Uint8ClampedArray | null>>();
  constructor(private z = 9) {}
  private tile(x: number, y: number) {
    const k = `${this.z}/${x}/${y}`; let t = this.tiles.get(k);
    if (!t) this.tiles.set(k, (t = (async () => {
      try {
        const r = await fetch(`${DEM_TILES}/${k}.png`); if (!r.ok) return null;
        const b = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }), c = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
        c.drawImage(b, 0, 0); return c.getImageData(0, 0, 256, 256).data;
      } catch { return null; }
    })()));
    return t;
  }
  /** Metres for [lat, lon] points; sea floor counts as sea level. */
  async sample(points: [number, number][]): Promise<Float32Array> {
    const n = 2 ** this.z * 256, out = new Float32Array(points.length);
    const px = points.map(([la, lo]) => { const s = Math.sin((la * Math.PI) / 180); return [((lo + 180) / 360) * n - 0.5, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n - 0.5]; });
    const need = new Map<string, Uint8ClampedArray | null>(), ks = new Set<string>();
    for (const [x, y] of px) for (const dx of [0, 1]) for (const dy of [0, 1]) ks.add(`${(Math.floor(x) + dx) >> 8},${(Math.floor(y) + dy) >> 8}`);
    await Promise.all([...ks].map(async (k) => { const [x, y] = k.split(',').map(Number); need.set(k, await this.tile(((x % 2 ** this.z) + 2 ** this.z) % 2 ** this.z, y)); }));
    const at = (x: number, y: number) => { const d = need.get(`${x >> 8},${y >> 8}`); if (!d) return 0; const i = ((y & 255) * 256 + (x & 255)) * 4; return Math.max(0, d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768); };
    px.forEach(([x, y], i) => { const X = Math.floor(x), Y = Math.floor(y), u = x - X, v = y - Y; out[i] = (at(X, Y) * (1 - u) + at(X + 1, Y) * u) * (1 - v) + (at(X, Y + 1) * (1 - u) + at(X + 1, Y + 1) * u) * v; });
    return out;
  }
}
