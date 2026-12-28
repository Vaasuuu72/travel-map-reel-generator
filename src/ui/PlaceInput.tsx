import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Gazetteer, countryName } from '../data/places';
import type { Place } from '../engine/types';

let gz: Promise<Gazetteer> | null = null;
const gazetteer = () => (gz ??= fetch('/places.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); }).then((d) => new Gazetteer(d)).catch((e) => { gz = null; throw e; }));

export function PlaceInput({ label, placeholder, onPick, onCancel, autoFocus, initial = '' }: { label: string; placeholder?: string; onPick: (p: Place) => void; onCancel?: () => void; autoFocus?: boolean; initial?: string }) {
  const [g, setG] = useState<Gazetteer | null>(null), [text, setText] = useState(initial), [open, setOpen] = useState(false), [i, setI] = useState(0), [failed, setFailed] = useState(false), id = useId(), ref = useRef<HTMLInputElement>(null);
  const load = () => { if (!g) gazetteer().then((x) => { setG(x); setFailed(false); }, () => setFailed(true)); };
  useEffect(() => { if (autoFocus) { ref.current?.focus(); ref.current?.select(); } }, [autoFocus]);
  const hits = useMemo(() => (g && text.trim() && text !== initial ? g.search(text) : []), [g, text, initial]); useEffect(() => setI(0), [hits]);
  const pick = (p: Place) => { onPick(p); setText(''); setOpen(false); };
  const show = open && text.trim().length > 0 && text !== initial;
  return (
    <div className="place">
      <input ref={ref} role="combobox" aria-label={label} aria-expanded={show} aria-controls={id} aria-activedescendant={show && hits[i] ? `${id}-${i}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} placeholder={placeholder} value={text}
        onFocus={() => { load(); setOpen(true); }} onBlur={() => { setOpen(false); onCancel?.(); }} onChange={(e) => { load(); setText(e.target.value); setOpen(true); }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setI((v) => Math.min(hits.length - 1, v + 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setI((v) => Math.max(0, v - 1)); } else if (e.key === 'Enter' && hits[i]) { e.preventDefault(); pick(hits[i]); } else if (e.key === 'Escape') { e.preventDefault(); setText(initial); setOpen(false); ref.current?.blur(); } }} />
      {show && (
        <ul id={id} role="listbox" aria-label={label} className="hits">
          {hits.map((p, k) => <li key={k} id={`${id}-${k}`} role="option" aria-selected={k === i} onPointerDown={(e) => { e.preventDefault(); pick(p); }} onPointerMove={() => setI(k)}><b>{p.name}</b><span>{[p.region, countryName(p.country)].filter((x) => x && x !== p.name).join(', ')}</span>{p.code && <em>{p.code}</em>}</li>)}
          {!hits.length && <li className="none">{failed ? 'The place list did not load. Check the server is running, then type again.' : !g ? 'Loading places…' : 'No match. Try the nearest town, an airport code, or a "lat, lon" pair.'}</li>}
        </ul>
      )}
    </div>
  );
}
