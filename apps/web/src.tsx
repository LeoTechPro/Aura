import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { AuraApi, CheckinInput, DaySummary, Today } from '../../packages/contracts/index.ts';
import { ApiError, createDemoApi, createGuestApi, liveApi, logout, telegramLogin } from './api.ts';
import { dayLabel, energyLabel, ENERGIES, hasRecord, localDay, meaningful, moodLabel, MOODS, weekRows } from './model.ts';
import './style.css';

// Fixed at build time. An authentication or network failure must never enter guest mode.
const guest = import.meta.env.MODE === 'guest';
type Telegram = { initData?: string; ready?:()=>void; expand?:()=>void };
const getTelegram=()=> (window as Window & {Telegram?:{WebApp?:Telegram}}).Telegram?.WebApp;
const iconPaths: Record<string,React.ReactNode> = {
  today:<><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2m0-14-2 2M7 17l-2 2"/></>,
  goals:<><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/></>,
  week:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m5 4h3m3 0h3m-9 4h3"/></>,
  arrow:<path d="M5 12h14m-6-6 6 6-6 6"/>,
  left:<path d="M19 12H5m6-6-6 6 6 6"/>,
  check:<path d="m5 12 4 4L19 6"/>,
  plus:<path d="M12 5v14M5 12h14"/>,
  logout:<><path d="M10 4H5v16h5m5-13 5 5-5 5m5-5H9"/></>,
  close:<path d="m6 6 12 12M18 6 6 18"/>,
};
function Icon({name,size=22}:{name:string;size?:number}) { return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{iconPaths[name]}</svg>; }
function Logo(){ return <div className="brand"><svg aria-hidden="true" width="35" height="35" viewBox="0 0 40 40"><defs><linearGradient id="logo" x1="0" x2="1" y1="0" y2="1"><stop stopColor="#b6dfba"/><stop offset="1" stopColor="#265c4c"/></linearGradient></defs><path fill="url(#logo)" d="M20 2C6 2 2 13 3 21c1 10 10 17 20 16 11-2 15-12 14-20-2-9-9-15-17-15ZM20 11c5 0 9 4 9 9s-4 9-9 9-9-4-9-9 4-9 9-9Z"/><circle cx="31" cy="8" r="3" fill="#ecf8d3"/></svg><span>Aura<span className="brand-dot">.</span></span></div>; }
function Banner({message,action}:{message:string;action?:React.ReactNode}) { return <div className="error-message" role="alert"><p>{message}</p>{action}</div>; }
function Auth({demo,error,retry}:{demo:()=>void;error?:string;retry:()=>void}) {
  const hasTelegram=Boolean(getTelegram()?.initData);
  return <main className="auth-shell"><Logo/><div className="welcome-orb" aria-hidden="true"><div/><div/></div><span className="eyebrow">ВАШ РИТМ. ВАШИ ЦЕЛИ.</span>
  <h1>Один шаг.<br/>В своём ритме.</h1><p className="intro">Aura помогает заметить, как вы себя чувствуете, и выбрать маленькое, посильное действие на сегодня.</p>
  {error&&<Banner message={error}/>}
  {hasTelegram?<button className="primary" onClick={retry}>Продолжить в Telegram <Icon name="arrow"/></button>:<a className="primary" href="/auth/login">Войти через Telegram <Icon name="arrow"/></a>}
  <button className="secondary" onClick={demo}>Попробовать демо</button>
  <p className="fineprint">Демо использует вымышленные данные. Вход не требуется; записи не сохраняются после выхода.</p></main>;
}
function CheckinView({day,existing,initial,onDraft,save,onCancel,busy,error,recover}:{day:string;existing:Today['checkin'];initial?:CheckinInput;onDraft:(value:CheckinInput)=>void;save:(value:CheckinInput)=>Promise<boolean>;onCancel:()=>void;busy:boolean;error?:string;recover?:React.ReactNode}) {
  const [step,setStep]=useState(0);
  const [draft,setDraft]=useState<CheckinInput>(initial??{day,mood:existing?.mood,energy:existing?.energy,note:existing?.note});
  const heading=useRef<HTMLHeadingElement>(null);
  useEffect(()=>{heading.current?.focus();},[step]);
  const update=(patch:Partial<CheckinInput>)=>{ const next={...draft,...patch};setDraft(next);onDraft(next); };
  const submit=()=>{if(meaningful(draft)) void save({...draft,note:draft.note?.trim()||null});};
  return <main className="checkin-screen">
    <div className="step-top"><button className="round-button" aria-label="Назад" onClick={()=>step>0?setStep(s=>s-1):onCancel()} disabled={busy}><Icon name="left"/></button><span>Время для себя</span><button className="round-button" aria-label="Закрыть опрос" onClick={onCancel} disabled={busy}><Icon name="close"/></button></div>
    <div className="progress" aria-label={`Вопрос ${step+1} из 3`}>{[0,1,2].map(n=><span key={n} className={n<=step?'filled':''}/>)}</div>
    <p className="eyebrow">ВОПРОС {step+1} ИЗ 3</p>
    <h1 ref={heading} tabIndex={-1}>{['Как ты себя чувствуешь?','Сколько у тебя энергии?','Есть что-то важное?'][step]}</h1>
    <p className="intro">{['Нет правильного ответа. Выбери то, что ближе сейчас.','Это поможет выбрать посильный следующий шаг.','Можешь добавить пару слов или оставить поле пустым.'][step]}</p>
    {step<2?<div className="choices" role="group" aria-label={step===0?'Настроение':'Энергия'}>
      {(step===0?MOODS:ENERGIES).map(option=><button type="button" className={'choice '+((step===0?draft.mood:draft.energy)===option.value?'selected':'')} aria-pressed={(step===0?draft.mood:draft.energy)===option.value} key={option.value} disabled={busy} onClick={()=>update(step===0?{mood:option.value as CheckinInput['mood']}:{energy:option.value as CheckinInput['energy']})}><span className="choice-icon" aria-hidden="true">{option.emoji}</span><span>{option.label}</span><span className="radio-mark">{(step===0?draft.mood:draft.energy)===option.value&&<Icon name="check" size={16}/>}</span></button>)}</div>:
      <div className="field"><label htmlFor="note">Заметка (необязательно)</label><textarea autoComplete="off" spellCheck={false} id="note" maxLength={500} rows={5} value={draft.note??''} onChange={e=>update({note:e.target.value})} placeholder="Сегодня мне важно…" disabled={busy}/><small>{(draft.note??'').length}/500</small></div>}
    {error&&<Banner message={error} action={recover}/>}
    <div className="step-actions">{step<2?<><button className="primary" disabled={busy||!(step===0?draft.mood:draft.energy)} onClick={()=>setStep(s=>s+1)}>Дальше <Icon name="arrow"/></button><button className="secondary" disabled={busy} onClick={()=>setStep(s=>s+1)}>Пропустить вопрос</button>{meaningful(draft)&&<button className="text-button" disabled={busy} onClick={submit}>{busy?'Сохраняем…':'Завершить и сохранить'}</button>}</>:<><button className="primary" disabled={busy||!meaningful(draft)} onClick={submit}>{busy?'Сохраняем…':'Сохранить отметку'} <Icon name="check"/></button><button className="secondary" disabled={busy} onClick={onCancel}>Выйти без сохранения</button></>}</div>
  </main>;
}
function SessionNotice({demo}:{demo:boolean}) {
 if (guest) return <p className="guest-notice"><strong>Без входа.</strong> Записи до закрытия или обновления.</p>;
 return demo ? <div className="demo-banner">ДЕМО · Вымышленные данные</div> : null;
}
function App({reset}:{reset:()=>void}){
 const day=useRef(localDay()).current;
 const [api,setApi]=useState<AuraApi>(()=>guest ? createGuestApi() : liveApi), [demo,setDemo]=useState(false);
 const [phase,setPhase]=useState<'load'|'auth'|'ready'|'error'>('load');
 const [today,setToday]=useState<Today|null>(null),[week,setWeek]=useState<DaySummary[]>([]),[weekLoading,setWeekLoading]=useState(true);
 const [tab,setTab]=useState<'today'|'goals'|'week'>('today'), [checking,setChecking]=useState(false),[draft,setDraft]=useState<CheckinInput>();
 const [title,setTitle]=useState(''),[error,setError]=useState(''),[loadError,setLoadError]=useState(''),[weekError,setWeekError]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[expired,setExpired]=useState(false);
 const inFlight=useRef(false), key=useRef(new Map<string,string>()), generation=useRef(0);
 const read=async(active:AuraApi,login=false)=>{
   const gen=++generation.current;setLoadError('');setWeekError('');setWeekLoading(true);
   try {
     // Bind a fresh Telegram launch before reading any existing browser session.
     const initData = !guest && login ? getTelegram()?.initData : undefined;
     if (initData) await telegramLogin(initData);
     const current=await active.today(day);
     if(gen!==generation.current)return;setToday(current);setPhase('ready');setExpired(false);
     try {const w=await active.week(day);if(gen===generation.current)setWeek(w);}catch(e){if(gen===generation.current)setWeekError(e instanceof Error?e.message:'Не удалось загрузить неделю.');}finally{if(gen===generation.current)setWeekLoading(false);}
   }catch(e){if(gen!==generation.current)return;const msg=e instanceof Error?e.message:'Не удалось загрузить данные.';setLoadError(msg);setPhase(e instanceof ApiError&&e.status===401?'auth':'error');}
 };
 useEffect(()=>{getTelegram()?.ready?.();getTelegram()?.expand?.();void read(api,true);},[]);
 const openDemo=()=>{const synthetic=createDemoApi();setApi(synthetic);setDemo(true);setPhase('load');setToday(null);setWeek([]);setError('');setTitle('');setDraft(undefined);setChecking(false);setTab('today');key.current.clear();void read(synthetic);};
 const retryLogin=async()=>{try{setLoadError('');setPhase('load');const initData=getTelegram()?.initData;if(initData){await telegramLogin(initData);await read(liveApi);}else{window.location.assign('/auth/login');}}catch(e){setPhase('auth');setLoadError(e instanceof Error?e.message:'Не удалось войти.');}};
 const refresh=async()=>{const gen=++generation.current;setWeekLoading(true);try{const updated=await api.today(day);if(gen!==generation.current)return;setToday(updated);try{const rows=await api.week(day);if(gen===generation.current){setWeek(rows);setWeekError('');}}catch(e){if(gen===generation.current)setWeekError(e instanceof Error?e.message:'Не удалось загрузить неделю.');}}finally{if(gen===generation.current)setWeekLoading(false);}};
 const mutate=async(id:string,fn:(key:string)=>Promise<unknown>,message:string):Promise<boolean>=>{
   if(inFlight.current)return false;inFlight.current=true;setBusy(true);setError('');setNotice('');
   let token=key.current.get(id);if(!token){token=crypto.randomUUID();key.current.set(id,token);}
   try{await fn(token);key.current.delete(id);setExpired(false);setNotice(message);try{await refresh();}catch(e){setNotice(message+' Обновите страницу для получения свежих данных.');}return true;}
   catch(e){setError(e instanceof Error?e.message:'Не удалось сохранить.');if(e instanceof ApiError&&e.status===401)setExpired(true);return false;}
   finally{inFlight.current=false;setBusy(false);}
 };
 const signOut=async()=>{if(inFlight.current)return;
   if(guest){if(window.confirm('Очистить все записи этого сеанса?'))reset();return;}
   if(!window.confirm(demo?'Выйти из демо? Вымышленные записи будут удалены.':'Выйти из Aura?'))return;
   inFlight.current=true;setBusy(true);setError('');
   try{if(!demo)await logout();generation.current++;setDemo(false);setApi(liveApi);setToday(null);setWeek([]);setTitle('');setDraft(undefined);setChecking(false);setPhase('auth');setLoadError('');setTab('today');setNotice('');key.current.clear();}
   catch(e){setError(e instanceof Error?e.message:'Не удалось выйти.');}
   finally{inFlight.current=false;setBusy(false);}
 };
 const recover=expired?(getTelegram()?.initData?<button className="secondary" onClick={async()=>{try{await telegramLogin(getTelegram()!.initData!);setExpired(false);setError('');}catch(e){setError(e instanceof Error?e.message:'Не удалось войти.');}}}>Войти снова</button>:<a className="secondary" href="/auth/login" target="_blank" rel="noopener noreferrer">Войти в новой вкладке</a>):null;
 if(phase==='auth')return <Auth demo={openDemo} error={loadError} retry={()=>void retryLogin()}/>;
 if(phase==='load')return <main className="auth-shell"><Logo/><div className="loader" aria-hidden="true"/><p role="status">Загружаем Aura…</p></main>;
 if(phase==='error'||!today)return <main className="auth-shell"><Logo/><h1>Не удалось загрузить Aura</h1><Banner message={loadError}/><button className="primary" onClick={()=>void read(api,true)}>Повторить</button>{!guest&&<button className="secondary" onClick={openDemo}>Открыть синтетическое демо</button>}</main>;
 if(checking)return <div className="app-shell"><SessionNotice demo={demo}/><CheckinView day={day} existing={today.checkin} initial={draft} onDraft={setDraft} busy={busy} error={error} recover={recover} onCancel={()=>{setChecking(false);setError('');}} save={async value=>{const ok=await mutate('checkin:'+JSON.stringify(value),k=>api.checkin(value,k),'Отметка сохранена.');if(ok){setDraft(undefined);setChecking(false);}return ok;}}/></div>;
 const goal=today.goals.find(g=>g.id===today.suggestion.goalId);
 const pending=today.actions.filter(a=>a.status==='pending');
 const navigate=(t:typeof tab)=>{setTab(t);setError('');setNotice('');};
 return <div className="app-shell">
   <SessionNotice demo={demo}/>
   <header className="topbar"><Logo/><button className="round-button" onClick={()=>void signOut()} title={guest?'Очистить сеанс':'Выйти'} aria-label={guest?'Очистить сеанс':'Выйти'} disabled={busy}><Icon name="logout" size={19}/></button></header>
   <main className="content" id="main">
     {tab==='today'&&<>
       <section className="greeting"><p className="eyebrow">{dayLabel(day)}</p><h1>Сегодня.</h1><p className="intro">Не всё сразу. Просто один шаг вперёд.</p></section>
       <section className="checkin-card">
         <div className="orb" aria-hidden="true"><div/></div><div className="checkin-copy"><span className="eyebrow">ВНУТРЕННИЙ РИТМ</span><h2>{today.checkin?'Ты уже отметил день':'Как ты сегодня?'}</h2><p>{today.checkin?`${moodLabel(today.checkin.mood)} · Энергия: ${energyLabel(today.checkin.energy).toLowerCase()}`:'Остановись на минуту. Прислушайся к себе.'}</p><button className="pill" onClick={()=>{setChecking(true);setError('');}}>{today.checkin?'Изменить отметку':'Отметить состояние'} <Icon name="arrow" size={17}/></button></div>
       </section>
       <section className="section-title"><h2>Один следующий шаг</h2><span className="tiny-label">НА СЕГОДНЯ</span></section>
       {pending.length>0?<>{pending.map(action=><article className="action-card" key={action.id}><div className="action-meta"><span className="badge">В процессе</span><span>{action.minutes} мин</span></div><h3>{action.text}</h3><div className="goal-line"><Icon name="goals" size={18}/>{today.goals.find(g=>g.id===action.goalId)?.title??'Небольшой шаг для себя'}</div><div className="action-buttons"><button className="primary" disabled={busy} onClick={()=>void mutate('status:'+action.id+':done',k=>api.setActionStatus(action.id,'done',k),'Шаг отмечен выполненным.')}><Icon name="check" size={20}/> Выполнено</button><button className="secondary" disabled={busy} onClick={()=>void mutate('status:'+action.id+':skipped',k=>api.setActionStatus(action.id,'skipped',k),'Шаг пропущен. Это нормально.')}>Пропустить шаг</button></div></article>)}</>:
        <article className="action-card"><div className="action-meta"><span className="badge"><span className="sparkle">✧</span> Предложение Aura</span><span>{today.suggestion.minutes} мин</span></div><h3>{today.suggestion.text}</h3><div className="goal-line"><Icon name="goals" size={18}/>{goal?.title??'Без выбранной цели'}</div><p className="muted">Это лишь предложение. Решение всегда за тобой.</p><button className="primary" disabled={busy} onClick={()=>void mutate('action:'+JSON.stringify(today.suggestion),k=>api.confirmAction({day,...today.suggestion},k),'Шаг выбран.')}>Выбрать этот шаг <Icon name="arrow"/></button>{!goal&&<button className="text-button" onClick={()=>navigate('goals')}>Создать свою цель</button>}</article>}
       {today.actions.some(a=>a.status!=='pending')&&<section className="completed"><h2>Сегодня уже сделано</h2>{today.actions.filter(a=>a.status!=='pending').map(a=><div key={a.id} className="completed-row"><Icon name={a.status==='done'?'check':'close'} size={18}/><span>{a.text}</span><span className="muted">{a.status==='done'?'Готово':'Пропуск'}</span></div>)}</section>}
     </>}
     {tab==='goals'&&<><section className="greeting"><p className="eyebrow">ТО, ЧТО ВАЖНО</p><h1>Мои цели.</h1><p className="intro">До трёх целей. Меньше шума, больше внимания к важному.</p></section>
       <div className="section-title"><h2>Активные цели</h2><span>{today.goals.filter(g=>g.active).length}/3</span></div>
       <div className="goal-list">{today.goals.filter(g=>g.active).map((g,i)=><article className="goal-card" key={g.id}><div className="goal-symbol"><Icon name="goals"/></div><div><span className="eyebrow">ЦЕЛЬ {i+1}</span><h3>{g.title}</h3></div></article>)}</div>
       {today.goals.filter(g=>g.active).length<3&&<form className="action-card form-card" onSubmit={async e=>{e.preventDefault();if(!title.trim())return;const ok=await mutate('goal:'+title.trim(),k=>api.addGoal(title.trim(),k),'Цель создана.');if(ok)setTitle('');}}><h2>Новая цель</h2><label htmlFor="title">Что тебе важно?</label><input autoComplete="off" spellCheck={false} id="title" value={title} maxLength={120} required onChange={e=>setTitle(e.target.value)} placeholder="Например, читать чаще" disabled={busy}/><button type="submit" className="primary" disabled={busy||!title.trim()}><Icon name="plus"/> Создать цель</button></form>}
     </>}
     {tab==='week'&&<><section className="greeting"><p className="eyebrow">ПОСЛЕДНИЕ 7 ДНЕЙ</p><h1>Твоя неделя.</h1><p className="intro">Это наблюдение, а не соревнование. Пустые дни — нормально.</p></section>
       {weekLoading?<p role="status">Загружаем неделю…</p>:weekError?<Banner message={weekError} action={<button className="secondary" onClick={async()=>{try{setWeek(await api.week(day));setWeekError('');}catch(e){setWeekError(e instanceof Error?e.message:'Не удалось загрузить неделю.');}}}>Повторить</button>}/>:<div className="week-list">{weekRows(day,week).map(d=><article key={d.day} className={'day-row '+(!hasRecord(d)?'gap':'')}><div><strong>{dayLabel(d.day,true)}</strong>{d.day===day&&<small>Сегодня</small>}</div>{hasRecord(d)?<><div className="day-state"><span>{d.checkinCount?moodLabel(d.mood):'Без отметки'}</span><small>{d.checkinCount?`Энергия: ${energyLabel(d.energy).toLowerCase()}`:' '}</small></div><div className="day-count"><span>Готово: {d.doneCount}</span><small>Пропущено: {d.skippedCount}{d.pendingCount>0?` · В планах: ${d.pendingCount}`:""}</small></div></>:<span className="gap-label">Нет записей</span>}</article>)}</div>}
     </>}
     {error&&<Banner message={error} action={recover}/>}
     <p className="notice" role="status">{notice}</p>
   </main>
   <nav className="bottom-nav" aria-label="Основная навигация">{([{id:'today',label:'Сегодня'},{id:'goals',label:'Цели'},{id:'week',label:'Неделя'}] as const).map(item=><button key={item.id} aria-current={tab===item.id?'page':undefined} onClick={()=>navigate(item.id)} disabled={busy}><Icon name={item.id}/><span>{item.label}</span></button>)}</nav>
 </div>;
}
function Root(){
 const [session,setSession]=useState(0);
 return <App key={session} reset={()=>setSession(n=>n+1)}/>;
}
createRoot(document.getElementById('root')!).render(<Root/>);
