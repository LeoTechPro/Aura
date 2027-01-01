import type { CheckinInput, DaySummary, Energy, Mood } from '../../packages/contracts/index.ts';
export const MOODS: Array<{ value: Mood; label: string }> = [
  {value:'low',label:'Тяжело'}, {value:'uneasy',label:'Тревожно'},
  {value:'neutral',label:'Ровно'}, {value:'good',label:'Хорошо'}, {value:'great',label:'Отлично'}
];
export const ENERGIES: Array<{ value: Energy; label: string }> = [
  {value:'low',label:'Мало'}, {value:'medium',label:'Достаточно'}, {value:'high',label:'Много'}
];
export function localDay(date = new Date()): string {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
// Use a calendar boundary so daylight-saving days may be 23 or 25 hours.
export function untilTomorrow(now = new Date()): number {
  const next = new Date(now);
  next.setHours(24,0,0,0);
  return next.getTime() - now.getTime();
}
const dayFormats: Partial<Record<'short'|'long',Intl.DateTimeFormat>> = {};
export function dayLabel(day: string, short = false): string {
  const weekday = short ? 'short' : 'long';
  const formatter = dayFormats[weekday] ??= new Intl.DateTimeFormat('ru-RU',{
    weekday, day:'numeric', month:short?'numeric':'long', timeZone:'UTC',
  });
  return formatter.format(new Date(day+'T12:00:00Z'));
}
export function meaningful(input: CheckinInput): boolean {
  return Boolean(input.mood || input.energy || input.note?.trim());
}
export function hasRecord(row: DaySummary): boolean {
  return row.checkinCount > 0 || row.doneCount > 0 || row.skippedCount > 0 || row.pendingCount > 0;
}
export function moodLabel(mood: Mood | null): string { return MOODS.find(m=>m.value===mood)?.label ?? 'Не указано'; }
export function energyLabel(energy: Energy | null): string { return ENERGIES.find(e=>e.value===energy)?.label ?? 'Не указано'; }
