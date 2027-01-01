import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Action, ActionSuggestion, CheckinInput, DaySummary, Today } from '../../packages/contracts/index.ts';
import { ApiError, commands, liveApi as api, requestKey, telegram } from './api.ts';
import { dayLabel, energyLabel, ENERGIES, hasRecord, localDay, meaningful, moodLabel, MOODS, weekRows } from './model.ts';
import './aura-theme.css';
import './style.css';

const iconPaths: Record<string,React.ReactNode> = {
  today:<><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2"/></>,
  goals:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>,
  week:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m5 4h3m3 0h3m-9 4h3"/></>,
  arrow:<path d="M5 12h14m-6-6 6 6-6 6"/>,
  left:<path d="M19 12H5m6-6-6 6 6 6"/>,
  check:<path d="m5 12 4 4L19 6"/>,
  plus:<path d="M12 5v14M5 12h14"/>,
  info:<><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.3"/></>,
  bell:<><path d="M18 10a6 6 0 0 0-12 0c0 5-2 5-2 7h16c0-2-2-2-2-7M10 20c1 1 3 1 4 0"/></>,
  edit:<path d="m15 5 4 4M4 20l4-1L21 6l-4-4L4 15Z"/> ,
  close:<path d="m6 6 12 12M18 6 6 18"/>,
};
function Icon({name,size=22}:{name:string;size?:number}) { return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{iconPaths[name]}</svg>; }
function Logo(){ return <div className="brand"><svg aria-hidden="true" width="35" height="35" viewBox="0 0 40 40"><defs><linearGradient id="logo" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#d3acff"/><stop offset="1" stopColor="#70469e"/></linearGradient></defs><path fill="url(#logo)" d="M20 2C6 2 2 13 3 21c1 10 10 17 20 16 11-2 15-12 14-20-2-9-9-15-17-15ZM20 11c5 0 9 4 9 9s-4 9-9 9-9-4-9-9 4-9 9-9Z"/><circle cx="31" cy="8" r="3" fill="#ffe8b7"/></svg><span>Aura<span className="brand-dot">.</span></span></div>; }
function Banner({message,action}:{message:string;action?:React.ReactNode}) { return <div className="error-message" role="alert"><p>{message}</p>{action}</div>; }
function CheckinView({day,existing,initial,onDraft,save,onCancel,busy,error,recover}:{day:string;existing:Today['checkin'];initial?:CheckinInput;onDraft:(value:CheckinInput)=>void;save:(value:CheckinInput)=>Promise<boolean>;onCancel:()=>void;busy:boolean;error?:string;recover?:React.ReactNode}) {
  const [step,setStep]=useState(0);
  const [draft,setDraft]=useState<CheckinInput>(initial??{day,mood:existing?.mood,energy:existing?.energy,note:existing?.note});
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus({preventScroll:true});window.scrollTo(0,0);},[step]);
  const update=(patch:Partial<CheckinInput>)=>{ const next={...draft,...patch};setDraft(next);onDraft(next); };
  const submit=()=>{if(meaningful(draft)) void save({...draft,note:draft.note?.trim()||null});};
  return <main className="checkin-screen">
    <div className="step-top"><button className="round-button" aria-label="Назад" onClick={()=>step>0?setStep(s=>s-1):onCancel()} disabled={busy}><Icon name="left"/></button><span>Время для себя</span><button className="round-button" aria-label="Закрыть опрос" onClick={onCancel} disabled={busy}><Icon name="close"/></button></div>
    <div className="progress" aria-label={`Вопрос ${step+1} из 3`}>{[0,1,2].map(n=><span key={n} className={n<=step?'filled':''}/>)}</div>
    <p className="eyebrow">ВОПРОС {step+1} ИЗ 3</p>
    <h1 ref={heading} tabIndex={-1}>{['Как ты себя чувствуешь?','Сколько у тебя энергии?','Есть что-то важное?'][step]}</h1>
    <p className="intro">{['Нет правильного ответа. Выбери то, что ближе сейчас.','Это поможет выбрать посильный следующий шаг.','Можешь добавить пару слов или оставить поле пустым.'][step]}</p>
    {step<2?<div className="choices" role="group" aria-label={step===0?'Настроение':'Энергия'}>
      {(step===0?MOODS:ENERGIES).map(option=><button type="button" className={'choice '+((step===0?draft.mood:draft.energy)===option.value?'selected':'')} aria-pressed={(step===0?draft.mood:draft.energy)===option.value} key={option.value} disabled={busy} onClick={()=>update(step===0?{mood:draft.mood===option.value?null:option.value as CheckinInput['mood']}:{energy:draft.energy===option.value?null:option.value as CheckinInput['energy']})}><span className="choice-icon" aria-hidden="true">{option.emoji}</span><span>{option.label}</span><span className="radio-mark">{(step===0?draft.mood:draft.energy)===option.value&&<Icon name="check" size={16}/>}</span></button>)}</div>:
      <div className="field"><label htmlFor="note">Заметка (необязательно)</label><textarea autoComplete="off" spellCheck={false} id="note" maxLength={500} rows={5} value={draft.note??''} onChange={e=>update({note:e.target.value})} placeholder="Сегодня мне важно…" disabled={busy}/><small>{(draft.note??'').length}/500</small></div>}
    {error&&<Banner message={error} action={recover}/>}
    <div className="step-actions">{step<2?<><button className="primary" disabled={busy||!(step===0?draft.mood:draft.energy)} onClick={()=>setStep(s=>s+1)}>Дальше <Icon name="arrow"/></button><button className="secondary" disabled={busy} onClick={()=>setStep(s=>s+1)}>Пропустить вопрос</button>{meaningful(draft)&&<button className="text-button" disabled={busy} onClick={submit}>{busy?'Сохраняем…':'Завершить и сохранить'}</button>}</>:<><button className="primary" disabled={busy||!meaningful(draft)} onClick={submit}>{busy?'Сохраняем…':'Сохранить отметку'} <Icon name="check"/></button><button className="secondary" disabled={busy} onClick={onCancel}>Выйти без сохранения</button></>}</div>
  </main>;
}

const botName: string | undefined = import.meta.env.VITE_BOT_USERNAME;
const botLink = botName && /^[a-z][a-z0-9_]{1,28}bot$/i.test(botName)
  ? 'https://t.me/' + botName + '?start=aura' : undefined;
const nav = [{id:'today',label:'Сегодня'},{id:'goals',label:'Цели'},{id:'week',label:'Неделя'}] as const;
type Tab = typeof nav[number]['id'];
type Mutation = (id: string, fn: (key:string)=>Promise<Today>, message: string) => Promise<boolean>;
type Shared = { today: Today; busy: boolean; mutate: Mutation };
const failure = (e: unknown) => e instanceof ApiError ? e.message : 'Не удалось загрузить данные. Попробуй ещё раз.';

function FontCredit() {
  return <p className="font-credit">Шрифт intData Display · <a href="https://intdata.pro/" target="_blank" rel="noopener noreferrer">intdata.pro</a></p>;
}

function OpenInTelegram({error}:{error?:string}) {
  return <main className="auth-shell">
    <Logo/><div className="welcome-orb" aria-hidden="true"><div/></div>
    <span className="eyebrow">В СВОЁМ РИТМЕ</span>
    <h1>Один шаг<br/>на сегодня.</h1>
    <p className="intro">Открой Aura в Telegram. Добавь цель, отметь, как ты себя чувствуешь, и выбери посильный шаг.</p>
    {error && <Banner message={error}/>}
    {botLink && <a className="primary" href={botLink}>Открыть в Telegram <Icon name="arrow"/></a>}
    <p className="fineprint">В чате нажми «Старт», затем «Открыть Aura».</p>
    <FontCredit/>
  </main>;
}

function StepComposer({today,busy,mutate,goals}:{goals:()=>void} & Shared) {
  const { day, suggestion } = today;
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState('');
  const [goalId, setGoalId] = useState(suggestion.goalId ?? '');
  const [minutes, setMinutes] = useState(String(suggestion.minutes));
  const goal = today.goals.find(g=>g.id === suggestion.goalId);
  const select = (value: ActionSuggestion & {custom?:true}) =>
    mutate('action:'+JSON.stringify(value),key=>commands(day).confirmAction({day,...value},key),'Шаг выбран.');
  if (custom) return <form className="action-card form-card" onSubmit={e=>{
    e.preventDefault();
    if (text.trim()) void select({text:text.trim(),goalId:goalId||null,minutes:Number(minutes),custom:true});
  }}>
    <h2>Свой шаг</h2>
    <label htmlFor="step">Что ты хочешь сделать?</label>
    <input id="step" required autoComplete="off" maxLength={240} placeholder="Прочитать две страницы" value={text} onChange={e=>setText(e.target.value)} disabled={busy}/>
    {today.goals.length>0&&<><label htmlFor="goal">Для какой цели?</label>
      <select id="goal" value={goalId} onChange={e=>setGoalId(e.target.value)} disabled={busy}>
        {today.goals.map(g=><option key={g.id} value={g.id}>{g.title}</option>)}
        <option value="">Без цели</option>
      </select></>}
    <label htmlFor="minutes">Время в минутах</label>
    <input type="number" inputMode="numeric" id="minutes" min="1" max="60" step="1" required value={minutes} onChange={e=>setMinutes(e.target.value)} disabled={busy}/>
    <button className="primary" disabled={busy||!text.trim()}>Выбрать свой шаг <Icon name="check"/></button>
    <button type="button" className="secondary" disabled={busy} onClick={()=>setCustom(false)}>К предложению Aura</button>
  </form>;
  return <article className="action-card">
    <div className="action-meta"><span className="badge"><span className="sparkle">✧</span> Предложение Aura</span><span>{suggestion.minutes} мин</span></div>
    <h3>{suggestion.text}</h3>
    <div className="goal-line suggestion-goal"><Icon name="goals" size={18}/>{goal?.title??'Без выбранной цели'}</div>
    <button className="primary" disabled={busy} onClick={()=>void select(suggestion)}>Выбрать этот шаг <Icon name="arrow"/></button>
    <div className="alternatives">
      <button className="text-button" disabled={busy} onClick={()=>{setCustom(true);setGoalId(suggestion.goalId??'');setMinutes(String(suggestion.minutes));}}>
        <Icon name="edit" size={17}/> Свой шаг
      </button>
      {!goal&&<button className="text-button" disabled={busy} onClick={goals}>Создать цель</button>}
    </div>
  </article>;
}

function Pending({action,today,busy,mutate}:Shared & {action:Action}) {
  const {id,reminderAt} = action;
  const due = reminderAt && new Date(reminderAt*1000).toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit'});
  return <article className="action-card">
    <div className="action-meta"><span className="badge">В процессе</span><span>{action.minutes} мин</span></div>
    <h3>{action.text}</h3>
    <div className="goal-line"><Icon name="goals" size={18}/>{today.goals.find(g=>g.id===action.goalId)?.title??'Шаг для себя'}</div>
    <div className="action-buttons">
      <button className="primary" disabled={busy} onClick={()=>void mutate('done:'+id,k=>commands(today.day).setActionStatus(id,'done',k),'Шаг выполнен.')}>
        <Icon name="check" size={20}/> Выполнено
      </button>
      <button className="secondary" disabled={busy} onClick={()=>void mutate('skipped:'+id,k=>commands(today.day).setActionStatus(id,'skipped',k),'Шаг пропущен.')}>Пропустить шаг</button>
      <button className="text-button" disabled={busy} onClick={()=>void mutate('reminder:'+id+':'+!due,k=>commands(today.day).setReminder(id,!due,k),due?'Напоминание отменено.':'Бот напомнит один раз в Telegram.')}>
        <Icon name="bell" size={19}/>{due?'Отменить напоминание на '+due:'Напомнить через '+action.minutes+' мин'}
      </button>
    </div>
  </article>;
}

function TodayView({start,goals,...shared}:Shared & {start:()=>void;goals:()=>void}) {
  const {today,busy} = shared;
  const {day,checkin,actions} = today;
  const pending = actions.filter(a=>a.status==='pending');
  const resolved = actions.filter(a=>a.status!=='pending');
  return <>
    <section className="greeting greeting-today"><p className="eyebrow">{dayLabel(day)}</p><h1>Сегодня.</h1>
      <p className="intro">Не всё сразу. Просто один шаг вперёд.</p>
    </section>
    <section className="checkin-card">
      <div className="orb" aria-hidden="true"><div/></div>
      <div className="checkin-copy"><span className="eyebrow">ВНУТРЕННИЙ РИТМ</span>
        <h2>{checkin?'Отметка на сегодня':'Как ты сегодня?'}</h2>
        <p>{checkin?[checkin.mood&&moodLabel(checkin.mood),checkin.energy&&'Энергия — '+energyLabel(checkin.energy).toLowerCase()].filter(Boolean).join(' · ')||'Заметка сохранена':<><span className="short-hide">Остановись на минуту. </span>Прислушайся к себе.</>}</p>
        <button className="pill" onClick={start} disabled={busy}>{checkin?'Изменить отметку':'Отметить состояние'} <Icon name="arrow" size={17}/></button>
      </div>
    </section>
    <section className="section-title"><h2>Один следующий шаг</h2><span className="tiny-label">НА СЕГОДНЯ</span></section>
    {pending.length ? pending.map(action=><Pending key={action.id} action={action} {...shared}/>) :
      <StepComposer {...shared} goals={goals}/>}
    {resolved.length>0&&<section className="completed"><h2>Итоги дня</h2>
      {resolved.map(a=><div key={a.id} className="completed-row">
        <Icon name={a.status==='done'?'check':'close'} size={18}/><span>{a.text}</span>
        <span className="muted">{a.status==='done'?'Готово':'Пропуск'}</span>
      </div>)}
    </section>}
  </>;
}

function GoalsView({today,busy,mutate,back}:Shared & {back:()=>void}) {
  const [title,setTitle] = useState('');
  const [closing,setClosing] = useState('');
  return <>
    <section className="greeting"><p className="eyebrow">ТО, ЧТО ВАЖНО</p><h1>Мои цели.</h1>
      <p className="intro">Выбери до трёх целей. Для первой Aura предложит шаг. Для любой из них можно придумать свой.</p>
    </section>
    <div className="section-title"><h2>Активные цели</h2><span>{today.goals.length}/3</span></div>
    <div className="goal-list">{today.goals.map((g,i)=>
      <article className="goal-card" key={g.id}>
        <div className="goal-symbol"><Icon name="goals"/></div>
        <div><span className="eyebrow">ЦЕЛЬ {i+1}</span><h3>{g.title}</h3>
          {closing===g.id ? <div className="finish-options">
            <button disabled={busy} onClick={()=>void mutate('archive:'+g.id,k=>commands(today.day).archiveGoal(g.id,k),'Цель завершена. Сделанные шаги останутся в обзоре.')}>Завершить цель</button>
            <button disabled={busy} onClick={()=>setClosing('')}>Отмена</button>
          </div> : <button className="small-link" disabled={busy} onClick={()=>setClosing(g.id)}>Завершить</button>}
        </div>
      </article>)}</div>
    {today.goals.length<3 && <form className="action-card form-card" onSubmit={async e=>{
      e.preventDefault();
      if (!title.trim()) return;
      if (await mutate('goal:'+title.trim(),k=>commands(today.day).addGoal(title.trim(),k),'Цель создана.')) setTitle('');
    }}>
      <h2>Новая цель</h2><label htmlFor="title">Что тебе важно?</label>
      <input autoComplete="off" spellCheck={false} id="title" value={title} maxLength={120} required onChange={e=>setTitle(e.target.value)} placeholder="Например, читать чаще" disabled={busy}/>
      <button type="submit" className="primary" disabled={busy||!title.trim()}><Icon name="plus"/> Создать цель</button>
    </form>}
    {today.goals.length>0&&<button className="secondary" disabled={busy} onClick={back}>К шагу на сегодня <Icon name="arrow"/></button>}
  </>;
}

function WeekView({day,expired}:{day:string;expired:()=>void}) {
  const [results,setResults] = useState<DaySummary[]>();
  const [error,setError] = useState('');
  const [attempt,setAttempt] = useState(0);
  useEffect(()=>{
    let active = true;
    setError('');
    void api.week(day).then(rows=>{if(active)setResults(rows);}).catch(e=>{
      if(!active)return;
      if(e instanceof ApiError && e.code==='UNAUTHORIZED') expired();
      else setError(failure(e));
    });
    return ()=>{active=false;};
  },[day,attempt]);
  const rows = results && weekRows(day,results);
  return <>
    <section className="greeting"><p className="eyebrow">ПОСЛЕДНИЕ 7 ДНЕЙ</p><h1>Твоя неделя.</h1>
      <p className="intro">Здесь видно, сколько было сил и что удалось сделать. Пустые дни — нормально.</p></section>
    {error ? <Banner message={error} action={<button className="secondary" onClick={()=>setAttempt(n=>n+1)}>Повторить</button>}/> :
      !rows ? <p role="status">Загружаем неделю…</p> :
      <>
        <div className="summary">
          <div><strong>{rows.filter(d=>d.checkinCount>0).length} / 7</strong><span>Дней с отметкой</span></div>
          <div><strong>{rows.reduce((n,d)=>n+d.doneCount,0)}</strong><span>Шагов сделано</span></div>
        </div>
        <div className="week-list">{rows.map(d=><article key={d.day} className={'day-row '+(!hasRecord(d)?'gap':'')}>
          <div><strong>{dayLabel(d.day,true)}</strong>{d.day===day&&<small>Сегодня</small>}</div>
          {hasRecord(d) ? <>
            <div className="day-state"><span>{d.checkinCount?moodLabel(d.mood):'Без отметки'}</span>
              {d.energy&&<small>Энергия — {energyLabel(d.energy).toLowerCase()}</small>}
            </div>
            <div className="day-count"><span>Готово: {d.doneCount}</span>
              <small>Пропущено: {d.skippedCount}{d.pendingCount>0?' · В планах: '+d.pendingCount:''}</small>
            </div>
          </> : <span className="gap-label">Нет записей</span>}
        </article>)}</div>
      </>}
  </>;
}

function Records({back,reset,expired}:{back:()=>void;reset:()=>void;expired:()=>void}) {
  const [busy,setBusy] = useState(false);
  const [confirmation,setConfirmation] = useState('');
  const [error,setError] = useState('');
  const [empty,setEmpty] = useState(false);
  async function change() {
    if (busy) return;
    setError('');setBusy(true);
    try {
      if (!confirmation) {
        const preview = await api.deletionPreview();
        if (preview.confirmation) setConfirmation(preview.confirmation);
        else setEmpty(true);
      } else {
        const response = await api.erase(confirmation);
        if (response.erased) reset();
      }
    } catch (e) {
      setConfirmation('');
      if (e instanceof ApiError && e.code==='UNAUTHORIZED') expired();
      else setError(failure(e));
    } finally {setBusy(false);}
  }
  return <main className="app-shell">
    <div className="topbar"><Logo/><button className="round-button" aria-label="Закрыть" onClick={back} disabled={busy}><Icon name="close"/></button></div>
    <section className="greeting"><p className="eyebrow">AURA В TELEGRAM</p>
      <h1>Твои записи.</h1>
      <p className="intro">Цели, отметки, заметки и шаги сохраняются в базе приложения на Telegram Serverless. При следующем входе из того же аккаунта они снова будут здесь.</p>
    </section>
    <article className="action-card">
      <h2>Что хранится</h2>
      <p>Записи связаны с твоим Telegram ID. Aura сохраняет историю изменений, пока ты её не удалишь. Не добавляй в заметки секреты и медицинские данные.</p>
      <h2>Как работает предложение</h2>
      <p>Время шага зависит от отмеченного уровня энергии. Ты можешь изменить шаг и время самостоятельно.</p>
      <h2>Уведомления</h2>
      <p>Бот напишет один раз, только если ты попросишь напомнить о шаге. Текст цели и заметок в сообщение не попадёт. Напоминание можно отменить под шагом.</p>
    </article>
    <FontCredit/>
    {error&&<Banner message={error}/>}
    {empty ? <p className="notice" role="status">Сохранённых записей нет.</p> :
      confirmation ? <article className="action-card">
        <h2>Удалить все записи?</h2>
        <p>Ты потеряешь все цели, отметки, заметки и шаги в Aura. Напоминания отменятся. Восстановить записи в приложении нельзя.</p>
        <button className="primary danger" onClick={()=>void change()} disabled={busy}>Да, удалить навсегда</button>
        <button className="secondary" onClick={()=>setConfirmation('')} disabled={busy}>Отмена</button>
      </article> : <button className="text-button delete" onClick={()=>void change()} disabled={busy}>Удалить мои записи</button>}
  </main>;
}

function App({reset}:{reset:()=>void}) {
  const day = useRef(localDay()).current;
  const [phase,setPhase] = useState<'load'|'outside'|'ready'|'error'>('load');
  const [today,setToday] = useState<Today>();
  const [tab,setTab] = useState<Tab>('today');
  const [checking,setChecking] = useState(false);
  const [records,setRecords] = useState(false);
  const [draft,setDraft] = useState<CheckinInput>();
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [busy,setBusy] = useState(false);
  const inFlight = useRef(false);
  const keys = useRef(new Map<string,string>());
  const generation = useRef(0);
  const pane = useRef<HTMLDivElement>(null);

  function expired() {
    generation.current++;
    keys.current.clear();setToday(undefined);setChecking(false);setDraft(undefined);
    setError(new ApiError('UNAUTHORIZED').message);setPhase('outside');
  }
  async function read() {
    const gen = ++generation.current;
    setError('');
    if (!telegram()?.initData) { setPhase('outside');return; }
    try {
      const current = await api.today(day).catch(error=>{
        if (error instanceof ApiError && error.code==='NETWORK' && gen===generation.current) return api.today(day);
        throw error;
      });
      if (gen!==generation.current)return;
      setToday(current);setPhase('ready');
    } catch (e) {
      if (gen!==generation.current)return;
      if (e instanceof ApiError && e.code==='UNAUTHORIZED') expired();
      else {setError(failure(e));setPhase('error');}
    }
  }
  useEffect(()=>{
    const client = telegram();
    const updateTheme = () => {
      const mode = client?.colorScheme;
      if (client?.initData && (mode==='dark' || mode==='light')) {
        document.documentElement.dataset.idTheme=mode;
      }
    };
    updateTheme();
    client?.onEvent?.('themeChanged',updateTheme);
    client?.ready?.();
    client?.expand?.();
    void read();
    const resume=()=>{
      if (document.visibilityState==='visible' && !inFlight.current) {
        if (localDay()!==day) reset();
        else void read();
      }
    };
    document.addEventListener('visibilitychange',resume);
    window.addEventListener('online',resume);
    return ()=>{generation.current++;client?.offEvent?.('themeChanged', updateTheme);document.removeEventListener('visibilitychange',resume);window.removeEventListener('online',resume);};
  },[]);
  useEffect(()=>{window.scrollTo(0,0);pane.current?.scrollTo(0,0);},[tab,records,checking,phase]);
  useEffect(()=>{
    if (error) pane.current?.querySelector('[role=alert]')?.scrollIntoView({block:'nearest'});
  },[error]);

  const mutate:Mutation = async (id,fn,message) => {
    if(inFlight.current)return false;
    inFlight.current=true;setBusy(true);setError('');setNotice('');
    ++generation.current;
    try {
      let key = keys.current.get(id);
      if (!key) {key=requestKey();keys.current.set(id,key);}
      const next = await fn(key);
      keys.current.delete(id);setNotice(message);
      setToday(next);
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.code==='UNAUTHORIZED') expired();
      else {
        if (e instanceof ApiError && e.code==='REMINDER_UNAVAILABLE') keys.current.delete(id);
        setError(failure(e));
      }
      return false;
    } finally {inFlight.current=false;setBusy(false);}
  };
  if (phase==='outside') return <OpenInTelegram error={error}/>;
  if (phase==='load') return <main className="auth-shell"><Logo/><div className="loader" aria-hidden="true"/><p role="status">Загружаем Aura…</p></main>;
  if (phase==='error'||!today) return <main className="auth-shell"><Logo/><h1>Нет связи с Aura</h1>
    {notice&&<p role="status">{notice}</p>}<Banner message={error}/>
    <button className="primary" onClick={()=>{setPhase('load');void read();}}>Повторить</button><FontCredit/></main>;
  if (records) return <Records back={()=>setRecords(false)} reset={reset} expired={expired}/>;
  const recover = <button className="secondary" onClick={()=>void read()} disabled={busy}>Обновить данные</button>;
  if (checking) return <div className="app-shell">
    <CheckinView day={day} existing={today.checkin} initial={draft} onDraft={setDraft} busy={busy} error={error} recover={recover}
      onCancel={()=>{setChecking(false);setDraft(undefined);setError('');}}
      save={async value=>{
        const ok=await mutate('checkin:'+JSON.stringify(value),k=>commands(day).checkin(value,k),'Отметка сохранена.');
        if(ok){setDraft(undefined);setChecking(false);}
        return ok;
      }}/>
  </div>;
  const navigate = (next: Tab) => {setTab(next);setError('');setNotice('');};
  const shared = {today,busy,mutate};
  return <div className="app-shell dashboard">
    <div className="pane" ref={pane}>
    <header className="topbar"><Logo/>
      <span className="identity"><Icon name="check" size={15}/>Вход через Telegram</span>
      <button className="round-button" onClick={()=>setRecords(true)} aria-label="Об Aura и моих записях" disabled={busy}><Icon name="info"/></button>
    </header>
    <main className="content" id="main">
      {tab==='today'&&<TodayView {...shared} start={()=>{setChecking(true);setError('');setNotice('');}} goals={()=>navigate('goals')}/>}
      {tab==='goals'&&<GoalsView {...shared} back={()=>navigate('today')}/>}
      {tab==='week'&&<WeekView day={day} expired={expired}/>}
      {error&&<Banner message={error} action={recover}/>}
      <p className="notice" role="status">{busy?'Сохраняем…':notice}</p>
    </main>
    </div>
    <nav className="bottom-nav" aria-label="Основная навигация">{nav.map(item=>
      <button key={item.id} aria-current={tab===item.id?'page':undefined} onClick={()=>navigate(item.id)} disabled={busy}>
        <Icon name={item.id}/><span>{item.label}</span>
      </button>)}</nav>
  </div>;
}

function Root(){
  const [session,setSession] = useState(0);
  return <App key={session} reset={()=>setSession(n=>n+1)}/>;
}
createRoot(document.getElementById('root')!).render(<Root/>);
