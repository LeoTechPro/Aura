import type { Action, CheckinInput, DaySummary, Energy, Mood, Today } from '../../packages/contracts/index.ts';
export const MOODS: Array<{ value: Mood; label: string; emoji: string }> = [
  {value:'low',label:'Тяжело',emoji:'☁️'}, {value:'uneasy',label:'Неспокойно',emoji:'〰️'},
  {value:'neutral',label:'Ровно',emoji:'◯'}, {value:'good',label:'Хорошо',emoji:'🌤️'}, {value:'great',label:'Отлично',emoji:'☀️'}
];
export const ENERGIES: Array<{ value: Energy; label: string; emoji: string }> = [
  {value:'low',label:'Мало',emoji:'◔'}, {value:'medium',label:'Достаточно',emoji:'◑'}, {value:'high',label:'Много',emoji:'●'}
];
export function localDay(date = new Date()): string {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
export function daysEnding(day: string): string[] {
  const d = new Date(day+'T12:00:00Z');
  return Array.from({length:7},(_,i) => {
    const n = new Date(d); n.setUTCDate(d.getUTCDate()-6+i);
    return n.toISOString().slice(0,10);
  });
}
export function dayLabel(day: string, short = false): string {
  return new Intl.DateTimeFormat('ru-RU',short ? {weekday:'short',day:'numeric',month:'numeric',timeZone:'UTC'} : {weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}).format(new Date(day+'T12:00:00Z'));
}
export function meaningful(input: CheckinInput): boolean {
  return Boolean(input.mood || input.energy || input.note?.trim());
}
export function weekRows(day: string, results: DaySummary[]): DaySummary[] {
  return daysEnding(day).map(d => results.find(r=>r.day===d) ?? {day:d,mood:null,energy:null,checkinCount:0,doneCount:0,skippedCount:0,pendingCount:0});
}
export function hasRecord(row: DaySummary): boolean {
  return row.checkinCount > 0 || row.doneCount > 0 || row.skippedCount > 0 || row.pendingCount > 0;
}
export function pendingActions(today: Today): Action[] { return today.actions.filter(a=>a.status==='pending'); }
export function moodLabel(mood: Mood | null): string { return MOODS.find(m=>m.value===mood)?.label ?? 'Не указано'; }
export function energyLabel(energy: Energy | null): string { return ENERGIES.find(e=>e.value===energy)?.label ?? 'Не указано'; }
