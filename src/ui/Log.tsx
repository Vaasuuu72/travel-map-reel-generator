import { useEffect, useRef, useState } from 'react';
import { countryName } from '../data/places';
import { css } from '../engine/palette';
import type { Mode, Trip } from '../engine/types';
import type { Route as R } from '../engine/types';
import { Icon } from './icons'; import { PlaceInput } from './PlaceInput'; import { useStore } from './store';

export const MODES: { id: Mode; name: string }[] = [{ id: 'flight', name: 'Flight' }, { id: 'car', name: 'Car' }, { id: 'train', name: 'Train' }, { id: 'ferry', name: 'Ferry' }];
const fmt = (km: number, mi: boolean) => `${Math.round(mi ? km * 0.621371 : km).toLocaleString('en-US')} ${mi ? 'mi' : 'km'}`;

function Row({ t, i, route, active, onSeek, drag }: { t: Trip; i: number; route?: R; active: boolean; onSeek: () => void; drag: { over: number | null; set: (v: { from: number; over: number } | null) => void; from: number | null } }) {
  const s = useStore(), [edit, setEdit] = useState<'from' | 'to' | null>(null), li = useRef<HTMLLIElement>(null), prev = s.trips[i - 1], loose = i === 0 || prev.to.lat !== t.from.lat || prev.to.lon !== t.from.lon;
  useEffect(() => { if (active) { const e = li.current, p = e?.parentElement; if (e && p && p.scrollHeight > p.clientHeight) { const a = e.offsetTop - p.scrollTop; if (a < 0 || a > p.clientHeight - e.offsetHeight) p.scrollTo({ top: e.offsetTop - p.clientHeight / 2, behavior: 'smooth' }); } } }, [active]);
  const rough = route && !route.precise && t.mode !== 'flight';
  return (
    <li ref={li} className={`row${active ? ' active' : ''}${drag.over === i ? (drag.from! < i ? ' after' : ' before') : ''}`} style={{ '--c': route ? css(route.color) : 'transparent' } as React.CSSProperties}
      onDragOver={(e) => { if (drag.from !== null) { e.preventDefault(); if (drag.over !== i) drag.set({ from: drag.from, over: i }); } }} onDrop={(e) => { e.preventDefault(); if (drag.from !== null) s.move(s.trips[drag.from].id, i); drag.set(null); }}>
      {loose && (edit === 'from' ? <PlaceInput label="Change starting place" autoFocus initial={t.from.name} onPick={(p) => { s.setFrom(t.id, p); setEdit(null); }} onCancel={() => setEdit(null)} /> : <button className="origin" onClick={() => setEdit('from')}>{i ? 'Then from' : 'From'} <b>{t.from.name}</b></button>)}
      <div className="line">
        <button className="grip" draggable aria-label={`Move ${t.to.name}. Use up and down arrow keys.`} onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', t.id); if (li.current) e.dataTransfer.setDragImage(li.current, 12, 20); drag.set({ from: i, over: i }); }} onDragEnd={() => drag.set(null)}
          onKeyDown={(e) => { if (e.key === 'ArrowUp') { e.preventDefault(); s.move(t.id, i - 1); } if (e.key === 'ArrowDown') { e.preventDefault(); s.move(t.id, i + 1); } }}><Icon n="grip" size={18} /></button>
        <label className="mode" title="Transport"><Icon n={t.mode} size={22} /><select aria-label={`Transport to ${t.to.name}`} value={t.mode} onChange={(e) => s.patch(t.id, { mode: e.target.value as Mode })}>{MODES.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <div className="who">{edit === 'to' ? <PlaceInput label={`Change ${t.to.name}`} autoFocus initial={t.to.name} onPick={(p) => { s.setTo(t.id, p); setEdit(null); }} onCancel={() => setEdit(null)} /> : <button className="dest" onClick={() => setEdit('to')} title="Change this place">{t.to.name}</button>}
          <span className="sub"><input type="date" aria-label={`Date of the trip to ${t.to.name}`} value={t.date ?? ''} onChange={(e) => s.patch(t.id, { date: e.target.value || undefined })} /><button className={`linger${t.linger ? ' on' : ''}`} aria-pressed={!!t.linger} title="Hold the camera closer and longer here" onClick={() => s.patch(t.id, { linger: !t.linger })}>Linger</button></span></div>
        <button className="km" onClick={onSeek} title={rough ? 'No mapped route found, so this is a straight line' : 'Show this trip in the preview'}>{route ? `${rough ? '≈ ' : ''}${fmt(route.km, s.settings.units === 'mi')}` : '…'}</button>
        <button className="x" aria-label={`Remove trip to ${t.to.name}`} onClick={() => s.remove(t.id)}><Icon n="close" size={16} /></button>
      </div>
    </li>
  );
}

export function Log({ routes, active, onSeek }: { routes: Map<string, R>; active: number; onSeek: (i: number) => void }) {
  const s = useStore(), { trips, start } = s, [drag, setDrag] = useState<{ from: number; over: number } | null>(null), last = trips.at(-1)?.to ?? start, home = trips[0]?.from;
  const dated = trips.map((t) => t.date).filter(Boolean) as string[], messy = dated.some((d, i) => i > 0 && d < dated[i - 1]), away = home && last && (home.lat !== last.lat || home.lon !== last.lon);
  return (
    <section className="log" aria-label="Trips">
      <div className="compose">
        <h2>{last ? <>After {last.name}, where next?</> : 'Where did the year begin?'}</h2>
        <PlaceInput key={trips.length + (start ? 'a' : 'b')} label={last ? 'Next destination' : 'Starting place'} placeholder={last ? 'City, town or airport code' : 'Your home city'} onPick={(p) => { last ? s.add(p) : s.begin(p); }} />
        <div className="tools">
          {away && trips.length > 0 && <button onClick={() => s.add(home)}>Return to {home.name}</button>}{messy && <button onClick={s.sortByDate}>Sort by date</button>}
          {!trips.length && <button onClick={s.sample}>Load the sample year</button>}{s.undo && <button onClick={s.restore}>Undo</button>}
        </div>
      </div>
      {trips.length ? <ol className="rows">{trips.map((t, i) => <Row key={t.id} t={t} i={i} route={routes.get(t.id)} active={active === i} onSeek={() => onSeek(i)} drag={{ from: drag?.from ?? null, over: drag && drag.over !== drag.from ? drag.over : null, set: setDrag }} />)}</ol>
        : <p className="empty">{start ? <>Starting from <b>{start.name}</b>, {countryName(start.country)}. Add the first place you travelled to.</> : 'Add your trips in order. Distances, routes and the film build themselves as you go.'}</p>}
    </section>
  );
}
