import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';

if (!isMainThread) {
  const { renderTile } = await import('./imagery.mjs');
  parentPort.on('message', async ({ id, z, x, y, quality }) => {
    try {
      const buf = await (await renderTile(z, x, y)).webp({ quality, effort: 3, smartSubsample: true }).toBuffer();
      parentPort.postMessage({ id, buf });
    } catch (e) { parentPort.postMessage({ id, error: String(e?.stack || e) }); }
  });
}

/** Fixed pool of tile renderers. Newest requests run first: the camera has usually moved on from old ones. */
export class TilePool {
  constructor(size = Math.max(2, Math.min(8, availableParallelism())), perWorker = 3) {
    this.queue = []; this.pending = new Map(); this.seq = 0;
    this.workers = Array.from({ length: size }, () => this.spawn());
    this.perWorker = perWorker;
  }
  spawn() {
    const w = new Worker(new URL(import.meta.url)); w.load = 0; w.unref();
    w.on('message', ({ id, buf, error }) => {
      const job = this.pending.get(id); this.pending.delete(id); w.load--;
      error ? job.reject(new Error(error)) : job.resolve(Buffer.from(buf)); this.pump();
    });
    w.on('error', (e) => { // a worker died, for instance out of memory: fail its tiles, carry on with a fresh one
      for (const [id, job] of this.pending) if (job.w === w) { this.pending.delete(id); job.reject(e); }
      this.workers[this.workers.indexOf(w)] = this.spawn(); this.pump();
    });
    return w;
  }
  render(z, x, y, quality = 86) {
    return new Promise((resolve, reject) => { this.queue.push({ z, x, y, quality, resolve, reject }); this.pump(); });
  }
  pump() {
    while (this.queue.length) {
      const w = this.workers.reduce((a, b) => (b.load < a.load ? b : a)); if (w.load >= this.perWorker) return;
      const job = this.queue.pop(), id = ++this.seq; job.w = w; this.pending.set(id, job); w.load++; w.ref();
      w.postMessage({ id, z: job.z, x: job.x, y: job.y, quality: job.quality });
    }
    if (!this.pending.size) this.workers.forEach((w) => w.unref());
  }
}
