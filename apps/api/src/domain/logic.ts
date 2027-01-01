import type { ActionSuggestion, CheckinInput, Energy, Goal, Mood } from '../../../../packages/contracts/index';

export class DomainError extends Error {
  constructor(public readonly code: string, public readonly status: number, message: string) {
    super(message);
    this.name = 'DomainError';
  }
}
export function invalid(message: string): never { throw new DomainError('INVALID_INPUT', 400, message); }
export function dayOf(value?: string): string {
  if (value === undefined) return new Date().toISOString().slice(0, 10);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000-')) return invalid('Expected a valid YYYY-MM-DD date.');
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return invalid('Expected a valid YYYY-MM-DD date.');
  return value;
}
export function weekDays(day?: string): string[] {
  const end = new Date(`${dayOf(day)}T00:00:00.000Z`);
  return Array.from({ length: 7 }, (_, index) => {
    const date = new Date(end.getTime() - (6 - index) * 86_400_000);
    return dayOf(date.toISOString().slice(0, 10));
  });
}
export function requiredText(value: unknown, limit: number, label: string): string {
  if (typeof value !== 'string' || !value.trim() || Array.from(value.trim()).length > limit || value.includes('\0')) return invalid(`${label} must contain 1–${limit} characters.`);
  return value.trim();
}
export function optionalText(value: unknown, limit: number, label: string): string | null {
  if (value === null || value === undefined || (typeof value === 'string' && !value.trim())) return null;
  return requiredText(value, limit, label);
}
export function mutationKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(value)) return invalid('Invalid idempotency key.');
  return value;
}
const moods = ['low', 'uneasy', 'neutral', 'good', 'great'] as const;
const energies = ['low', 'medium', 'high'] as const;
function optionalEnum<T extends string>(value: unknown, choices: readonly T[], label: string): T | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !choices.includes(value as T)) return invalid(`Invalid ${label}.`);
  return value as T;
}
export function normalizeCheckin(input: CheckinInput): { day: string; mood: Mood | null; energy: Energy | null; note: string | null } {
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.day !== 'string') return invalid('Expected a check-in and date.');
  const day = dayOf(input.day), mood = optionalEnum(input.mood, moods, 'mood'), energy = optionalEnum(input.energy, energies, 'energy'), note = optionalText(input.note, 500, 'Note');
  if (mood === null && energy === null && note === null) return invalid('Enter at least one check-in answer.');
  return { day, mood, energy, note };
}
export function suggest(energy: Energy | null, firstGoal?: Pick<Goal, 'id' | 'title'>): ActionSuggestion {
  const minutes = energy === 'low' ? 3 : energy === 'medium' ? 8 : energy === 'high' ? 15 : 5;
  const subject = firstGoal ? `к цели «${firstGoal.title}»` : 'к тому, что важно для тебя';
  const text = energy === 'low' ? `Сделай один совсем маленький шаг ${subject}.` : energy === 'high' ? `Сосредоточься на одном конкретном шаге ${subject}.` : energy === 'medium' ? `Выбери посильный шаг ${subject}.` : `Начни с одного простого шага ${subject}.`;
  return { goalId: firstGoal?.id ?? null, text, minutes };
}
export function normalizeSuggestion(input: ActionSuggestion & { day: string; custom?: true }): ActionSuggestion & { day: string; custom?: true } {
  if (!input || typeof input !== 'object' || Array.isArray(input) || typeof input.day !== 'string') return invalid('Expected a proposed action and date.');
  const day = dayOf(input.day);
  const goalId = input.goalId === null ? null : requiredText(input.goalId, 128, 'Goal ID');
  const text = requiredText(input.text, 240, 'Action');
  if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > 60) return invalid('Action duration must be 1–60 whole minutes.');
  if (input.custom !== undefined && input.custom !== true) return invalid('Custom action must be explicitly confirmed.');
  return { day, goalId, text, minutes: input.minutes, ...(input.custom === true ? { custom: true as const } : {}) };
}
