import type { Action, ActionSuggestion, AuraApi, Checkin, CheckinInput, DaySummary, Goal, Today } from '../../packages/contracts/index.ts';
import { daysEnding, localDay, meaningful } from './model.ts';
import { suggest } from '../api/src/domain/logic.ts';
export class ApiError extends Error {
  readonly status: number; readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status=status; this.code=code; }
}
async function request<T>(path: string, method='GET', value?: unknown, key?: string): Promise<T> {
  const headers = new Headers({'Accept':'application/json'});
  if (value !== undefined) headers.set('Content-Type','application/json');
  if (key) headers.set('Idempotency-Key',key);
  let response: Response;
  try { response=await fetch(path,{method,headers,credentials:'same-origin',body:value===undefined?undefined:JSON.stringify(value),cache:'no-store'}); }
  catch { throw new ApiError(0,'NETWORK','Нет связи. Проверьте подключение и повторите.'); }
  if (!response.ok) {
    const payload = await response.json().catch(()=>null) as {error?:{code?:unknown}} | null;
    const code = typeof payload?.error?.code === 'string' ? payload.error.code : 'HTTP_ERROR';
    const message = response.status===401 ? 'Войдите снова, чтобы продолжить.' : response.status===409 ? 'Данные изменились. Обновите и повторите.' : response.status===429 ? 'Слишком много запросов. Попробуйте чуть позже.' : response.status===403 ? 'Нет разрешения на это действие.' : response.status>=500 ? 'Сервис временно недоступен. Попробуйте ещё раз.' : 'Не удалось сохранить. Проверьте данные и повторите.';
    throw new ApiError(response.status,code,message);
  }
  if (response.status===204) return undefined as T;
  return response.json().catch(()=>{throw new ApiError(response.status,'INVALID_RESPONSE','Не удалось прочитать ответ сервиса. Попробуйте ещё раз.');}) as Promise<T>;
}
export const liveApi: AuraApi = {
  today: (day=localDay())=>request('/api/today?day='+encodeURIComponent(day)),
  week: (day=localDay())=>request('/api/week?day='+encodeURIComponent(day)),
  addGoal: (title,key)=>request('/api/goals','POST',{title},key),
  checkin: (input,key)=>request('/api/checkins','POST',input,key),
  confirmAction: (input,key)=>request('/api/actions','POST',input,key),
  setActionStatus: (id,status,key)=>request('/api/actions/'+encodeURIComponent(id),'PATCH',{status},key)
};
export const telegramLogin = (initData: string)=>request<unknown>('/auth/telegram','POST',{initData});
export const logout = ()=>request<unknown>('/auth/logout','POST');

// Both local modes live in one page's memory. Only the explicit demo has sample records.
export function createDemoApi(): AuraApi {
  const today=localDay(), createdAt = today+'T09:00:00Z';
  return sessionApi(
    [{id:'demo-goal',title:'Закончить небольшой личный проект',active:true,createdAt}],
    [{id:'demo-ci',day:daysEnding(today)[4],mood:'good',energy:'medium',note:null,createdAt}],
  );
}
export function createGuestApi(): AuraApi {
  return sessionApi([], []);
}
function sessionApi(goals: Goal[], checkins: Checkin[]): AuraApi {
  const today=localDay();
  let actions: Action[] = [];
  const operations = new Map<string,unknown>();
  const once = <T>(key:string,fn:()=>T):T => {
    if (operations.has(key)) return structuredClone(operations.get(key)) as T;
    const value=fn(); operations.set(key,structuredClone(value)); return structuredClone(value);
  };
  return {
    async today(day=today): Promise<Today> {
      const checkin=checkins.find(c=>c.day===day)??null;
      const goal=goals.find(g=>g.active);
      const suggestion = suggest(checkin?.energy ?? null, goal);
      return structuredClone({day,goals,checkin,suggestion,actions:actions.filter(a=>a.day===day)});
    },
    async week(day=today): Promise<DaySummary[]> {
      return daysEnding(day).map(d=>{
        const c=checkins.find(c=>c.day===d), a=actions.filter(a=>a.day===d);
        return {day:d,mood:c?.mood??null,energy:c?.energy??null,checkinCount:c?1:0,doneCount:a.filter(x=>x.status==='done').length,skippedCount:a.filter(x=>x.status==='skipped').length,pendingCount:a.filter(x=>x.status==='pending').length};
      });
    },
    async addGoal(title,key) { return once(key,()=>{
      if(goals.length>=3||!title.trim()) throw new ApiError(400,'INVALID','Можно создать до трёх целей.');
      const goal={id:crypto.randomUUID(),title:title.trim(),active:true,createdAt:new Date().toISOString()}; goals=[...goals,goal]; return goal;
    }); },
    async checkin(input:CheckinInput,key) { return once(key,()=>{
      if(!meaningful(input)) throw new ApiError(400,'INVALID','Ответьте хотя бы на один вопрос.');
      const entry={id:crypto.randomUUID(),day:input.day,mood:input.mood??null,energy:input.energy??null,note:input.note?.trim()||null,createdAt:new Date().toISOString()};
      checkins=[...checkins.filter(c=>c.day!==input.day),entry]; return entry;
    }); },
    async confirmAction(input:ActionSuggestion & {day:string},key) { return once(key,()=>{
      const action:Action={...input,id:crypto.randomUUID(),status:'pending',createdAt:new Date().toISOString()};
      actions=[...actions,action]; return action;
    }); },
    async setActionStatus(id,status,key) { return once(key,()=>{
      const old=actions.find(a=>a.id===id);
      if(!old) throw new ApiError(404,'NOT_FOUND','Действие не найдено.');
      const next={...old,status}; actions=actions.map(a=>a.id===id?next:a); return next;
    }); },
  };
}
