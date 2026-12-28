import { useCallback, useEffect, useRef, useState } from 'react';
import { Director } from '../engine/director';
import { css } from '../engine/palette';
import type { Timeline } from '../engine/timeline';
import type { Route } from '../engine/types';
import { Export } from './Export'; import { Icon } from './icons'; import { Log } from './Log'; import { parseFile, useStore } from './store'; import { Style } from './Style';

const clock = (t: number) => { const s = Math.floor(t + 0.05); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

export function App() {
  const { trips, settings, start } = useStore(), open = useStore((s) => s.open), clear = useStore((s) => s.clear);
  const [tl, setTl] = useState<Timeline | null>(null), [routes, setRoutes] = useState(new Map<string, Route>()), [playing, setPlaying] = useState(false), [t, setT] = useState(0), [building, setBuilding] = useState(true), [coarse, setCoarse] = useState(false), [exporting, setExporting] = useState(false), [tab, setTab] = useState<'trips' | 'style'>('trips'), [note, setNote] = useState(''), [fatal, setFatal] = useState('');
  const dir = useRef<Director | null>(null), slot = useRef<HTMLDivElement>(null), time = useRef(0), busy = useRef(false), wasPlaying = useRef(false), picker = useRef<HTMLInputElement>(null), still = useRef(0), rose = useRef<SVGGElement>(null);

  const paint = useCallback((v: number, final = false) => {
    const d = dir.current; if (!d?.timeline || busy.current) return; time.current = Math.max(0, Math.min(d.timeline.duration - 1 / 60, v)); setT(time.current); const me = ++still.current;
    rose.current?.setAttribute('transform', `rotate(${(time.current / d.timeline.duration) * 360})`);
    if (final) { d.setQuality(Math.min(2, Math.max(1, devicePixelRatio))); setCoarse(!d.renderAt(time.current)); (async () => { while (still.current === me && !busy.current && !d.renderAt(time.current)) await new Promise((r) => setTimeout(r, 120)); if (still.current === me) { d.renderAt(time.current); setCoarse(false); } })(); }
  }, []);

  useEffect(() => {
    let d: Director; try { d = new Director(); } catch (e) { setFatal('This browser could not start WebGL 2, which the map needs. Turn on hardware acceleration or try another browser.'); return; }
    dir.current = d; d.canvas.setAttribute('role', 'img'); d.canvas.setAttribute('aria-label', 'Preview of the travel film'); slot.current!.prepend(d.canvas); (window as any).__director = d; return () => { d.canvas.remove(); d.destroy(); dir.current = null; };
  }, []);

  // rebuild when the trips or style change, holding the same moment on screen
  useEffect(() => {
    const d = dir.current; if (!d) return; let live = true; setBuilding(true);
    const h = setTimeout(async () => { try { if (!(await d.load(trips, settings)) || !live) return; const keep = time.current, had = !!tl; setTl(d.timeline); setRoutes(new Map(d.routes.map((r) => [r.trip.id, r]))); setBuilding(false); if (!d.timeline) { time.current = 0; setT(0); } if (d.timeline) { paint(had ? keep : d.timeline.intro * 0.36, true); d.warm(); } } catch (e) { if (live) setFatal(`The film could not be built: ${(e as Error).message}`); } }, 160);
    return () => { live = false; clearTimeout(h); };
  }, [trips, settings]);

  useEffect(() => {
    if (!playing || !tl) return; const d = dir.current!; let raf = 0, last = performance.now(), slow = 0, q = Math.min(2, Math.max(1, devicePixelRatio)); still.current++; if (time.current > tl.duration - 0.1) time.current = 0; d.setQuality(q); let miss = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.12, (now - last) / 1000); last = now; const n = time.current + dt; if (n >= tl.duration - 1 / 60) { paint(tl.duration, true); setPlaying(false); return; }
      paint(n); const ok = d.renderAt(n); miss = ok ? 0 : miss + 1; setCoarse(miss > 25);
      slow = slow * 0.92 + dt * 0.08; if (slow > 0.034 && q > 0.75) { q = Math.max(0.75, q - 0.25); d.setQuality(q); slow = 0.016; } raf = requestAnimationFrame(tick);
    }; raf = requestAnimationFrame(tick); return () => { cancelAnimationFrame(raf); };
  }, [playing, tl, paint]);

  const toggle = useCallback(() => { setPlaying((p) => { if (p) setTimeout(() => paint(time.current, true)); return !p; }); }, [paint]);
  const seek = useCallback((v: number) => { setPlaying(false); paint(v, true); }, [paint]);
  useEffect(() => { const f = (e: KeyboardEvent) => { const el = e.target as HTMLElement; if (/INPUT|SELECT|TEXTAREA|BUTTON/.test(el.tagName) && (el as HTMLInputElement).type !== 'range' || exporting || !tl) return; if (e.code === 'Space') { e.preventDefault(); toggle(); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, [toggle, exporting, tl]);
  useEffect(() => { if (note) { const h = setTimeout(() => setNote(''), 6000); return () => clearTimeout(h); } }, [note]);

  const active = tl ? tl.legs.findIndex((l) => t >= l.t0 && t < l.end) : -1;
  const save = () => { const u = URL.createObjectURL(new Blob([JSON.stringify({ app: 'great-circle', trips, settings }, null, 1)], { type: 'application/json' })), a = document.createElement('a'); a.href = u; a.download = 'my-trips.json'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); };
  const load = async (f?: File) => { if (!f) return; try { open(parseFile(await f.text())); setNote(`Opened ${f.name}.`); } catch (e) { setNote(`Could not open ${f.name}. ${(e as Error).message}`); } };
  const mi = settings.units === 'mi';

  return (
    <div className="app">
      <header className="top">
        <h1><svg viewBox="0 0 40 40" width="34" height="34" aria-hidden><circle cx="20" cy="20" r="17" /><path d="M5.500 28.500C11 12 27 7 35 12.500" /><circle className="dot" cx="5.500" cy="28.500" r="2.600" /><circle className="dot" cx="35" cy="12.500" r="2.600" /></svg>Great Circle</h1>
        <p className="sum" aria-live="polite">{tl ? <><b>{Math.round(mi ? tl.km * 0.621371 : tl.km).toLocaleString('en-US')}</b> {mi ? 'miles' : 'km'} <i /> <b>{tl.legs.length}</b> {tl.legs.length === 1 ? 'trip' : 'trips'} <i /> <b>{tl.unique}</b> {tl.unique === 1 ? 'destination' : 'destinations'}</> : 'A year of travel, drawn on the real Earth'}</p>
        <nav><button onClick={() => picker.current?.click()}>Open</button><button onClick={save} disabled={!trips.length}>Save</button><button onClick={() => { setPlaying(false); clear(); setNote('Trips cleared. Undo is in the trip list.'); }} disabled={!trips.length && !start}>New</button><button className="go" disabled={!tl || building} onClick={() => { wasPlaying.current = playing; setPlaying(false); setExporting(true); }}>Export video</button></nav>
        <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => { load(e.target.files?.[0]); e.target.value = ''; }} />
      </header>
      <main>
        <div className={`side left${tab === 'trips' ? ' show' : ''}`}><Log routes={routes} active={active} onSeek={(i) => tl && seek(tl.legs[i].t0 + (tl.legs[i].t1 - tl.legs[i].t0) * 0.55)} /></div>
        <div className="stage">
          <svg className="rose" viewBox="-500 -500 1000 1000" aria-hidden><circle r="452" /><g ref={rose}>{Array.from({ length: 72 }, (_, i) => <path key={i} d={`M0 -452V${i % 6 ? (i % 2 ? -462 : -468) : -478}`} transform={`rotate(${i * 5})`} />)}{Array.from({ length: 12 }, (_, i) => <text key={i} y="-486" transform={`rotate(${i * 30})`}>{i ? i * 3 : 'N'}</text>)}<path className="needle" d="M0 -452l-11 26h22z" /></g></svg>
          <div className="film" ref={slot} onClick={() => tl && toggle()}>
            {!tl && !building && <div className="blank"><p>{start ? `Add a destination after ${start.name} to see the first shot.` : 'Your film appears here.'}</p></div>}
            {(building || coarse) && !fatal && <span className="status" role="status">{building ? 'Finding routes' : 'Sharpening imagery'}</span>}
            {fatal && <div className="blank"><p role="alert">{fatal}</p></div>}
          </div>
          <div className="deck">
            <button className="play" onClick={toggle} disabled={!tl} aria-label={playing ? 'Pause' : 'Play'}><Icon n={playing ? 'pause' : 'play'} size={24} /></button><button className="again" onClick={() => { time.current = 0; paint(0, false); setPlaying(true); }} disabled={!tl} aria-label="Replay from the start"><Icon n="replay" /></button>
            <div className="track">{tl && <>{tl.legs.map((l) => <i key={l.route.trip.id} style={{ left: `${(l.t0 / tl.duration) * 100}%`, width: `${((l.end - l.t0) / tl.duration) * 100}%`, background: css(l.route.color) }} />)}<b style={{ left: `${(t / tl.duration) * 100}%` }} /></>}<input type="range" aria-label="Position in the film" min={0} max={tl?.duration ?? 1} step={0.05} value={t} disabled={!tl} aria-valuetext={clock(t)} onChange={(e) => seek(+e.target.value)} /></div>
            <time>{clock(t)} / {clock(tl?.duration ?? 0)}</time>
          </div>
        </div>
        <div className={`side right${tab === 'style' ? ' show' : ''}`}><Style film={tl ? { length: tl.asked, seconds: tl.duration, trips: tl.legs.length } : undefined} /></div>
        <div className="tabs" role="tablist"><button role="tab" aria-selected={tab === 'trips'} onClick={() => setTab('trips')}>Trips</button><button role="tab" aria-selected={tab === 'style'} onClick={() => setTab('style')}>Style</button></div>
      </main>
      <footer>Your trips stay in this browser. Imagery: ESA WorldCover, Copernicus Sentinel-2. Terrain: AWS Terrain Tiles. Routes: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>. Places: GeoNames, OurAirports.</footer>
      {note && <div className="note" role="status">{note}</div>}
      {exporting && dir.current && <Export director={dir.current} onBusy={(b) => { busy.current = b; }} onClose={() => { setExporting(false); busy.current = false; paint(time.current, true); }} />}
    </div>
  );
}
