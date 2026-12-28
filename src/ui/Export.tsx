import { useEffect, useRef, useState } from 'react';
import type { Director } from '../engine/director';
import { exportMp4, pickCodec } from '../engine/exporter';
import { useStore } from './store';
import { Icon } from './icons';

export const CREDIT = 'Map imagery: ESA WorldCover 2021, contains modified Copernicus Sentinel data (CC BY 4.0). Routes: © OpenStreetMap contributors.';
const RATES: [number, string, string][] = [[12e6, 'Standard', 'Quick to upload'], [20e6, 'High', 'Best for Instagram'], [36e6, 'Master', 'For further editing']];
const clock = (s: number) => (s < 90 ? `${Math.max(1, Math.round(s))} s` : `${Math.round(s / 60)} min`);

export function Export({ director, onClose, onBusy }: { director: Director; onClose: () => void; onBusy: (b: boolean) => void }) {
  const dlg = useRef<HTMLDialogElement>(null), title = useStore((s) => s.settings.title), [fps, setFps] = useState<30 | 60>(30), [rate, setRate] = useState(20e6), [codec, setCodec] = useState<string | null | undefined>(), [run, setRun] = useState<{ i: number; n: number; eta: number } | null>(null), [file, setFile] = useState<File | null>(null), [url, setUrl] = useState(''), [err, setErr] = useState(''), [copied, setCopied] = useState(false), stop = useRef<AbortController | null>(null), dur = director.timeline!.duration;
  useEffect(() => { dlg.current?.showModal(); return () => stop.current?.abort(); }, []); useEffect(() => { pickCodec(rate).then(setCodec); }, [rate]);
  useEffect(() => { if (!file) return; const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u); }, [file]);
  useEffect(() => { if (!run) return; const f = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f); }, [!run]);
  const go = async () => {
    setErr(''); setFile(null); onBusy(true); const c = (stop.current = new AbortController()), t0 = performance.now(); let lock: any; try { lock = await (navigator as any).wakeLock?.request('screen'); } catch {}
    try { setRun({ i: 0, n: 1, eta: 0 }); let last = 0; const b = await exportMp4(director, { fps, bitrate: rate, signal: c.signal, progress: (i, n) => { const now = performance.now(); if (now - last > 200 || i === n) { last = now; setRun({ i, n, eta: ((now - t0) / 1000 / i) * (n - i) }); } } }); setFile(new File([b], `${title.trim().replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase() || 'great-circle'}-${fps}fps.mp4`, { type: 'video/mp4' })); }
    catch (e: any) { if (e?.name !== 'AbortError') setErr(e?.message || 'The export stopped unexpectedly. Try again, or choose 30 fps.'); } finally { lock?.release?.(); setRun(null); onBusy(false); stop.current = null; }
  };
  const share = file && navigator.canShare?.({ files: [file] }), pct = run ? (run.i / run.n) * 100 : 0;
  return (
    <dialog ref={dlg} className="export" onCancel={(e) => { if (run) e.preventDefault(); }} onClose={onClose} aria-label="Export video">
      <header><h2>{file ? 'Your film is ready' : run ? 'Rendering' : 'Export video'}</h2>{!run && <button className="x" aria-label="Close" onClick={() => dlg.current?.close()}><Icon n="close" /></button>}</header>
      {file ? <div className="done"><video src={url} controls playsInline loop /><div><p>1080 × 1920, {fps} fps, {(file.size / 1e6).toFixed(0)} MB. No watermark.</p><a className="go" href={url} download={file.name}><Icon n="down" />Download MP4</a>{share && <button onClick={() => navigator.share({ files: [file] }).catch(() => {})}>Share</button>}<button onClick={() => navigator.clipboard.writeText(CREDIT).then(() => setCopied(true))}>{copied ? 'Credit copied' : 'Copy data credit for the caption'}</button><button onClick={() => setFile(null)}>Export another version</button></div></div>
        : run ? <div className="run"><output>{pct.toFixed(0)}<small>%</small></output><progress value={run.i} max={run.n} /><p>Frame {run.i.toLocaleString('en-US')} of {run.n.toLocaleString('en-US')}{run.i > 20 ? `, about ${clock(run.eta)} left` : ''}. Keep this tab in front.</p><button onClick={() => stop.current?.abort()}>Cancel</button></div>
        : <form onSubmit={(e) => { e.preventDefault(); go(); }}>
          <fieldset className="seg"><legend>Frame rate</legend><div>{([30, 60] as const).map((f) => <label key={f} className={f === fps ? 'on' : ''}><input type="radio" name="fps" checked={f === fps} onChange={() => setFps(f)} />{f} fps</label>)}</div></fieldset>
          <fieldset className="rates"><legend>Quality</legend>{RATES.map(([r, n, h]) => <label key={r} className={r === rate ? 'on' : ''}><input type="radio" name="rate" checked={r === rate} onChange={() => setRate(r)} /><b>{n}</b><span>{h}</span><em>up to {Math.round((r * dur) / 8e6)} MB</em></label>)}</fieldset>
          <p>1080 × 1920 MP4, {Math.round(dur)} seconds. Every frame is rendered on this device and nothing is uploaded.</p>
          {codec === null && <p className="warn">This browser can’t write MP4 video. Open Great Circle in a current version of Chrome, Edge or Safari.</p>}{err && <p className="warn" role="alert">{err}</p>}
          <button className="go" disabled={!codec}>Render {Math.round(dur * fps).toLocaleString('en-US')} frames</button></form>}
    </dialog>
  );
}
