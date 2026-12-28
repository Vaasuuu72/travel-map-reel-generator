import { LOOKS, MODE_COLORS, PALETTES } from '../engine/palette';
import type { Look, PaletteId, Settings } from '../engine/types';
import { useStore } from './store';

const Seg = <T extends string | number>({ label, value, options, onChange, note }: { note?: string; label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
  <fieldset className="seg"><legend>{label}</legend><div>{options.map(([v, n]) => <label key={String(v)} className={v === value ? 'on' : ''}><input type="radio" name={label} checked={v === value} onChange={() => onChange(v)} />{n}</label>)}</div>{note && <small role="status">{note}</small>}</fieldset>);
const Range = ({ label, value, min, max, step = 0.05, ends, onChange }: { label: string; value: number; min: number; max: number; step?: number; ends: [string, string]; onChange: (v: number) => void }) => (
  <label className="range"><span>{label}</span><input type="range" {...{ min, max, step, value }} onChange={(e) => onChange(+e.target.value)} style={{ '--p': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} /><small><i>{ends[0]}</i><i>{ends[1]}</i></small></label>);
const Check = ({ label, k, hint }: { label: string; k: keyof Settings; hint?: string }) => { const s = useStore(); return <label className="check"><input type="checkbox" checked={!!s.settings[k]} onChange={(e) => s.set({ [k]: e.target.checked })} /><span>{label}{hint && <small>{hint}</small>}</span></label>; };

/** `film` is the real running time, which can't always shrink to the chosen length. */
export function Style({ film }: { film?: { length: number; seconds: number; trips: number } }) {
  const { settings: s, set } = useStore();
  return (
    <section className="style" aria-label="Style">
      <label className="text"><span>Title</span><input value={s.title} maxLength={28} onChange={(e) => set({ title: e.target.value })} /></label>
      <label className="text"><span>Opening line</span><input value={s.subtitle} maxLength={42} onChange={(e) => set({ subtitle: e.target.value })} /></label>
      <fieldset className="looks"><legend>Grade</legend><div>{(Object.keys(LOOKS) as Look[]).map((k) => <label key={k} className={s.look === k ? 'on' : ''}><input type="radio" name="look" checked={s.look === k} onChange={() => set({ look: k })} /><i className={`g-${k}`} />{LOOKS[k].name}</label>)}</div></fieldset>
      <fieldset className="pals"><legend>Route colours</legend><div>{([...Object.entries(PALETTES).map(([k, p]) => [k, p.name, p.colors.slice(0, 6)]), ['bymode', 'By transport', Object.values(MODE_COLORS)]] as [PaletteId, string, string[]][]).map(([k, n, c]) => <label key={k} className={s.palette === k ? 'on' : ''}><input type="radio" name="palette" checked={s.palette === k} onChange={() => set({ palette: k })} /><i>{c.map((x) => <b key={x} style={{ background: x }} />)}</i>{n}</label>)}</div></fieldset>
      <Seg label="Length" value={s.length} options={[[0, 'Auto'], [30, '30 s'], [45, '45 s'], [60, '60 s'], [90, '90 s']]} onChange={(length) => set({ length })} note={film && s.length === film.length && s.length > 0 && film.seconds > s.length + 1 ? `${film.trips} trips need at least ${Math.round(film.seconds)} s to stay easy to follow.` : undefined} />
      <Seg label="Distance in" value={s.units} options={[['km', 'Kilometres'], ['mi', 'Miles']]} onChange={(units) => set({ units })} />
      <Range label="Camera tilt" value={s.tilt} min={0} max={1} ends={['Overhead', 'Low and wide']} onChange={(tilt) => set({ tilt })} />
      <Range label="Camera distance" value={s.closeness} min={-1} max={1} ends={['Far', 'Close']} onChange={(closeness) => set({ closeness })} />
      <Range label="Flight arcs" value={s.arcHeight} min={0} max={1.6} ends={['Flat', 'High']} onChange={(arcHeight) => set({ arcHeight })} />
      <Range label="Line weight" value={s.lineWeight} min={1.5} max={6} step={0.25} ends={['Fine', 'Bold']} onChange={(lineWeight) => set({ lineWeight })} />
      <div className="checks"><Check label="3D mountains" k="relief" hint="Real elevation, slightly raised" /><Check label="City labels" k="labels" /><Check label="Trip dates" k="dates" /><Check label="Opening title" k="intro" /><Check label="Motion blur" k="motionBlur" hint="Applied to the exported video" /><Check label="Data credit on the last frame" k="credits" hint="If off, put the credit in your caption" /></div>
    </section>
  );
}
