import { dayOf, weekDays, requiredText, normalizeCheckin, normalizeSuggestion, invalid, suggest } from './logic.js';
import { store, missing, conflict } from './store.js';
import { schedule } from './reminders.js';

function fresh(data) {
  return { ...data, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
}

function matches(a, b) {
  return a.text === b.text && a.minutes === b.minutes && a.goalId === b.goalId;
}

export function createAuraService(db, owner, tasks) {
  const data = store(db, owner);
  const write = async (...args) => (await data.append(...args)).value;
  async function today(day) {
    const view = await data.daily(dayOf(day));
    const { customOnly, ...suggestion } = suggest(view.checkin?.energy, view.goals[0], view.actions);
    return { ...view, suggestion, ...(customOnly && {customOnly}) };
  }
  return {
    today,
    async week(day) { return data.week(weekDays(day)); },
    async addGoal(title, key) {
      const value = requiredText(title, 120, 'Title');
      return write('goal', key, { title: value }, async () => {
        if ((await data.goals()).length >= 3) throw conflict('GOAL_LIMIT');
        return { value: fresh({ title: value, active: true }) };
      });
    },
    async archiveGoal(goalId, key) {
      const id = requiredText(goalId, 128, 'Goal ID');
      return write('archive', key, { id }, async () => {
        const goal = (await data.goals()).find(g => g.id === id);
        if (!goal) throw missing('GOAL_NOT_FOUND');
        return { value: { ...goal, active: false } };
      });
    },
    async checkin(input, key) {
      const entry = normalizeCheckin(input);
      if (input.quick === undefined) return write('checkin', key, entry, () => ({ value: fresh(entry) }));
      if (input.quick !== true || !entry.mood || Object.hasOwn(input, 'energy') || Object.hasOwn(input, 'note')) {
        invalid('A quick check-in only changes the mood.');
      }
      const { day, mood } = entry;
      // Preserve the latest details inside the same optimistic update as the new mood.
      return write('checkin', key, { day, mood, quick:true }, async () => {
        const checkin = await data.checkinDetails(day);
        return { value:fresh({ day, mood, energy:checkin?.energy ?? null, note:checkin?.note ?? null }) };
      });
    },
    async confirmAction(input, key) {
      const proposal = normalizeSuggestion(input);
      const { custom, ...action } = proposal;
      return write('action', key, proposal, async () => {
        const view = await today(action.day);
        if (!custom && (view.customOnly || !matches(action, view.suggestion))) throw conflict('SUGGESTION_CHANGED');
        if (action.goalId && !view.goals.some(goal => goal.id === action.goalId)) throw missing('GOAL_NOT_FOUND');
        const pending = view.actions.find(a => a.status === 'pending' && matches(a, action));
        if (pending) {
          const { reminderAt, ...original } = pending;
          return { value: original, item: '' };
        }
        return { value: fresh({ ...action, status: 'pending' }) };
      });
    },
    async setActionStatus(actionId, status, key) {
      const id = requiredText(actionId, 128, 'Action ID');
      if (!['done', 'skipped'].includes(status)) invalid('Invalid status.');
      return write('resolve', key, { id, status }, async () => {
        const action = await data.currentAction(id);
        return { value: { ...action, status } };
      });
    },
    async setReminder(actionId, enabled, key) {
      const id = requiredText(actionId, 128, 'Action ID');
      if (typeof enabled !== 'boolean') invalid('Choose whether to receive a reminder.');
      const receipt = await data.append('reminder', key, { id, enabled }, async () => {
        const action = await data.currentAction(id);
        const dueAt = enabled ? Math.floor(Date.now() / 1000) + action.minutes * 60 : null;
        return { day: action.day, value: { id, enabled, dueAt } };
      });
      return schedule(db, tasks, owner, receipt);
    },
    async deletionPreview() {
      const { confirmation } = await data.deletionPreview();
      return { confirmation };
    },
    erase: data.erase,
  };
}
