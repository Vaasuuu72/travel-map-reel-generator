// Pre-renders the global base (z0-6) that ships with the app. z6 is rendered from
// source imagery; z5..0 are area-averaged from it. Resumable.
// usage: node tools/bake_base.mjs [OUT=public/tiles/sat]
import { mkdir, writeFile, access, readFile } from 'node:fs/promises';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import sharp from 'sharp';

const Z = 6, OUT = process.argv[2] || workerData?.OUT || 'public/tiles/sat', N = 2 ** Z, JOBS = 4;
const path = (z, x, y) => `${OUT}/${z}/${x}/${y}.webp`;
const has = (p) => access(p).then(() => true, () => false);

if (!isMainThread) {
  const { renderTile } = await import('../server/imagery.mjs');
  // Counter-based work sharing by row; walking a row keeps the block cache warm.
  const next = new Int32Array(workerData.shared);
  const rows = Array.from({ length: N }, (_, i) => i).sort((a, b) => Math.abs(a - 28) - Math.abs(b - 28));
  for (let r; (r = Atomics.add(next, 0, 1)) < N;) {
    const y = rows[r], t = Date.now();
    const todo = []; for (let x = 0; x < N; x++) if (!(await has(path(Z, x, y)))) todo.push(x);
    const run = async () => { for (let x; (x = todo.shift()) !== undefined;) {
      await mkdir(`${OUT}/${Z}/${x}`, { recursive: true });
      await writeFile(path(Z, x, y), await (await renderTile(Z, x, y)).webp({ quality: 82, effort: 4, smartSubsample: true }).toBuffer());
    } };
    await Promise.all([run(), run()]);
    console.log(`row ${y} done ${((Date.now() - t) / 1000).toFixed(1)}s (${r + 1}/${N})`);
  }
  process.exit(0);
} else {
  const shared = new SharedArrayBuffer(4);
  await Promise.all(Array.from({ length: JOBS }, () => new Promise((ok, no) => {
    new Worker(new URL(import.meta.url), { workerData: { shared, OUT } }).on('exit', ok).on('error', no);
  })));
  for (let z = Z - 1; z >= 0; z--) for (let x = 0; x < 2 ** z; x++) {
    await mkdir(`${OUT}/${z}/${x}`, { recursive: true });
    for (let y = 0; y < 2 ** z; y++) {
      const parts = await Promise.all([0, 1, 2, 3].map(async (k) => ({ input: await sharp(await readFile(path(z + 1, x * 2 + (k & 1), y * 2 + (k >> 1)))).resize(256, 256, { kernel: 'lanczos3' }).png().toBuffer(), left: (k & 1) * 256, top: (k >> 1) * 256 })));
      await writeFile(path(z, x, y), await sharp({ create: { width: 512, height: 512, channels: 3, background: '#000' } }).composite(parts).webp({ quality: 88, effort: 4, smartSubsample: true }).toBuffer());
    }
  }
  console.log('base complete');
}
