import { useEffect, useRef, useState } from 'react';
import type { CheckinInput, Mood, QuickCheckin, Today } from '../../packages/contracts/index.ts';
import { ENERGIES, MOODS, energyLabel, meaningful } from './model.ts';

const mouths:Record<Mood,string> = {
  low:'M9 22q7-9 14 0', uneasy:'M10 21l12-3', neutral:'M10 21h12',
  good:'M9 18q7 9 14 0', great:'M9 18h14q-7 13-14 0Z',
};
function Face({mood}:{mood:Mood}) {
  return <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="16" cy="16" r="14"/>
    <path d={mood==='great'?'M9 13q2-4 4 0m6 0q2-4 4 0':'M11 12v1.4M21 12v1.4'}/>
    <path d={mouths[mood]}/>
  </svg>;
}

type Props = {
  today:Today;
  busy:boolean;
  save:(input:CheckinInput | QuickCheckin)=>Promise<boolean>;
};
type Details = Pick<CheckinInput,'energy'|'note'> & { clearMood?:boolean };

export function CheckinCard({today:{day,checkin},busy,save}:Props) {
  const [details,edit] = useState<Details>();
  const [uncertain,setUncertain] = useState(false);
  useEffect(()=>setUncertain(false),[checkin]);
  const commit = async (input:CheckinInput | QuickCheckin) => {
    const ok = await save(input);
    setUncertain(!ok);
    return ok;
  };
  const trigger = useRef<HTMLButtonElement>(null);
  const [expanded, show] = useState(false);
  const input = { day, mood:details?.clearMood?null:checkin?.mood, energy:details?.energy, note:details?.note?.trim()||null };
  const close = () => { show(false); edit(undefined); trigger.current?.focus({preventScroll:true}); };
  const summary = [checkin?.energy && 'Энергия · '+energyLabel(checkin.energy).toLowerCase(), checkin?.note && 'Заметка'].filter(Boolean).join(' · ');
  return <section className="mood-card" aria-labelledby="mood-label">
    <div className="mood-title">
      <h2 id="mood-label">Как ты сегодня?</h2>
      {checkin && !uncertain && <span className="saved">✓ Сохранено</span>}
    </div>
    <div className="mood-picker" role="group" aria-label="Нажми, чтобы сохранить настроение">
      {MOODS.map(({value,label})=><button type="button" key={value} aria-pressed={!uncertain && checkin?.mood===value}
        aria-disabled={busy} onClick={async()=>{
          if (busy || (!uncertain && checkin?.mood===value)) return;
          if (await commit({day,mood:value,quick:true})) edit(d=>d && {...d,clearMood:false});
        }}><Face mood={value}/><span>{label}</span></button>)}
    </div>
    <button ref={trigger} className="detail-toggle" type="button" aria-controls="details"
      aria-expanded={expanded} aria-disabled={busy} onClick={()=>{
        if (busy) return;
        if (!details) edit({energy:checkin?.energy,note:checkin?.note});
        show(!expanded);
      }}>
      <span>{expanded?'Скрыть детали':summary||'Энергия и заметка'}</span>
      <span aria-hidden="true">{expanded?'−':'+'}</span>
    </button>
    <div id="details" hidden={!expanded}>
      {details && <form className="details-form" onSubmit={async e=>{
        e.preventDefault();
        if (!busy && meaningful(input) && await commit(input)) close();
      }} onKeyDown={e=>{if(e.key==='Escape' && !busy) close();}}>
        <fieldset><legend>Сколько сил?</legend>
          <div className="energy-options">
            {ENERGIES.map(({value,label})=><button key={value} type="button" aria-pressed={details.energy===value}
              disabled={busy} onClick={()=>edit({...details,energy:details.energy===value?null:value})}>{label}</button>)}
          </div>
        </fieldset>
        <div className="field">
          <label htmlFor="note">Заметка (необязательно)</label>
          <textarea autoComplete="off" spellCheck={false} id="note" maxLength={500} rows={3}
            value={details.note??''} onChange={e=>edit({...details,note:e.target.value})}
            placeholder="Что хочется запомнить?" disabled={busy}/>
          <small>{(details.note??'').length}/500</small>
        </div>
        {checkin?.mood && <label className="clear-mood"><input type="checkbox" checked={!!details.clearMood}
          disabled={busy} onChange={e=>edit({...details,clearMood:e.target.checked})}/>Убрать настроение из отметки</label>}
        <div className="detail-actions">
          <button type="submit" className="primary" disabled={busy||!meaningful(input)}>Сохранить отметку</button>
          <button className="text-button" type="button" disabled={busy} onClick={close}>Отмена</button>
        </div>
      </form>}
    </div>
  </section>;
}
