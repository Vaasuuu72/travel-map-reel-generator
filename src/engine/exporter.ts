import { BufferTarget, Mp4OutputFormat, Output, VideoSample, VideoSampleSource, canEncodeVideo } from 'mediabunny';
import type { Director } from './director';
import { ToI420 } from './yuv';

export interface ExportOptions { fps: 30 | 60; bitrate: number; from?: number; to?: number; signal?: AbortSignal; progress?: (done: number, total: number, waiting: boolean) => void }

/** H.264 in the browser; null when this browser has no encoder for 1080 x 1920. */
export async function pickCodec(bitrate: number) {
  const o = { width: 1080, height: 1920, bitrate } as const; if (typeof VideoEncoder === 'undefined') return null;
  for (const codec of ['avc', 'hevc'] as const) if (await canEncodeVideo(codec, o).catch(() => false)) return codec; return null;
}

/** Renders every frame to completion, in order, then hands back a finished MP4. Nothing is dropped, however slow the machine. */
export async function exportMp4(d: Director, o: ExportOptions): Promise<Blob> {
  const codec = await pickCodec(o.bitrate); if (!codec) throw new Error('This browser cannot encode MP4 video. Current Chrome, Edge or Safari can.');
  d.setQuality(2); const target = new BufferTarget(), out = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const src = new VideoSampleSource({ codec, bitrate: o.bitrate, keyFrameInterval: 2, latencyMode: 'quality' }); out.addVideoTrack(src, { frameRate: o.fps });
  const a = Math.round((o.from ?? 0) * o.fps), b = Math.round((o.to ?? d.timeline!.duration) * o.fps);
  const yuv = new ToI420(d.canvas.width, d.canvas.height), colorSpace = { primaries: 'bt709', transfer: 'bt709', matrix: 'bt709', fullRange: false } as const;
  const add = async (i: number) => { const f = new VideoSample(yuv.convert(d.canvas), { format: 'I420', codedWidth: yuv.w, codedHeight: yuv.h, timestamp: i / o.fps, duration: 1 / o.fps, colorSpace }); try { await src.add(f); } finally { f.close(); } };
  let breath = performance.now(); // hand the page back often, so Cancel answers at once
  try {
    await out.start();
    for (let i = a; i < b; i++) { await d.film(i / o.fps, o.fps, o.signal); await add(i - a); o.progress?.(i - a + 1, b - a, false); if (performance.now() - breath > 30) { await new Promise((r) => setTimeout(r)); breath = performance.now(); } if (o.signal?.aborted) throw new DOMException('Cancelled', 'AbortError'); }
    await out.finalize(); return new Blob([target.buffer!], { type: 'video/mp4' });
  } catch (e) { await out.cancel().catch(() => {}); throw e; } finally { yuv.destroy(); }
}
