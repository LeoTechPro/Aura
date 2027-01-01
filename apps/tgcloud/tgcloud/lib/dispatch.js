import { createAuraService } from './service.js';
import { DomainError, invalid } from './logic.js';
import { isOwner } from './store.js';

const fields = {
  today: ['day'],
  week: ['day'],
  addGoal: ['title', 'key'],
  archiveGoal: ['id', 'key'],
  checkin: ['day', 'mood', 'energy', 'note', 'key'],
  confirmAction: ['day', 'goalId', 'text', 'minutes', 'custom', 'key'],
  setActionStatus: ['id', 'status', 'key'],
  setReminder: ['id', 'enabled', 'key'],
  deletionPreview: [],
  erase: ['confirmation'],
};

export async function dispatch(name, input, ctx, db, tasks) {
  const user = ctx?.initData?.user;
  if (!isOwner(user?.id) || (user.is_bot !== undefined && user.is_bot !== false)) {
    throw new DomainError('UNAUTHORIZED', 401, 'Open Aura in Telegram.');
  }
  if (!Object.hasOwn(fields, name) || !input || typeof input !== 'object' ||
      Array.isArray(input) || Object.keys(input).some(k => !fields[name].includes(k))) {
    invalid('Unexpected input.');
  }
  const service = createAuraService(db, user.id, tasks);
  const { day, key, id } = input;
  switch (name) {
    case 'today': return service.today(day);
    case 'week': return service.week(day);
    case 'addGoal': return service.addGoal(input.title, key);
    case 'archiveGoal': return service.archiveGoal(id, key);
    case 'checkin': return service.checkin(input, key);
    case 'confirmAction': return service.confirmAction(input, key);
    case 'setActionStatus': return service.setActionStatus(id, input.status, key);
    case 'setReminder': return service.setReminder(id, input.enabled, key);
    case 'deletionPreview': return service.deletionPreview();
    case 'erase': return service.erase(input.confirmation);
  }
}
