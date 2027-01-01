import type { AuraApi } from '../../packages/contracts/index.ts';
import { localDay } from './model.ts';

type Failure = { status?: number; parameters?: { code?: string } };
type Telegram = {
  initData?: string;
  colorScheme?: 'dark' | 'light';
  onEvent?: (event: 'themeChanged', fn: () => void) => void;
  offEvent?: (event: 'themeChanged', fn: () => void) => void;
  ready?: () => void;
  expand?: () => void;
  Serverless?: {
    call(name: string, input: object, callback: (err: Failure | null, value: unknown) => void): void;
  };
};
export const telegram = () => (window as Window & { Telegram?: { WebApp?: Telegram } }).Telegram?.WebApp;

const messages: Record<string, string> = {
  UNAUTHORIZED: 'Открой Aura заново из чата с ботом.',
  GOAL_LIMIT: 'Можно вести до трёх целей. Сначала заверши одну из них.',
  GOAL_NOT_FOUND: 'Цель уже недоступна. Обнови данные и выбери другую.',
  SUGGESTION_CHANGED: 'Предложение изменилось. Обнови данные и выбери шаг заново.',
  ACTION_ALREADY_RESOLVED: 'Шаг уже отмечен. Обнови данные.',
  ACTION_NOT_FOUND: 'Шаг не найден. Обнови данные.',
  INVALID_INPUT: 'Проверь заполненные поля.',
  IDEMPOTENCY_CONFLICT: 'Запрос уже обработан. Обнови данные.',
  DATA_CHANGED: 'Появились новые записи. Проверь их перед удалением.',
  REMINDER_UNAVAILABLE: 'Напоминание не удалось включить. Попробуй позже.',
  UNAVAILABLE: 'Aura временно недоступна. Попробуй ещё раз.',
  BUSY: 'Сохраняется другое изменение. Повтори запрос.',
  LIMIT: 'Слишком много запросов. Попробуй чуть позже.',
  NETWORK: 'Нет ответа от Telegram. Проверь связь и повтори запрос.',
};

export class ApiError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(Object.hasOwn(messages, code) ? messages[code] : messages.UNAVAILABLE);
    this.code = code;
  }
}

function call<T>(name: keyof AuraApi, input: object): Promise<T> {
  const app = telegram();
  if (!app?.initData) return Promise.reject(new ApiError('UNAUTHORIZED'));
  if (!app.Serverless?.call) return Promise.reject(new ApiError('UNAVAILABLE'));
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new ApiError('NETWORK')), 15000);
    try {
      // The Telegram SDK supplies signed init data. Never copy it into the
      // request, a URL, application storage, diagnostics or an error message.
      app.Serverless!.call(name, input, (error, value) => {
        clearTimeout(timer);
        if (error) {
          const code = error.status === 401 ? 'UNAUTHORIZED' : error.status === 429 ? 'LIMIT'
            : error.status === 0 ? 'NETWORK' : error.parameters?.code ?? 'UNAVAILABLE';
          reject(new ApiError(code));
        } else if (!value || typeof value !== 'object') {
          reject(new ApiError('UNAVAILABLE'));
        } else resolve(value as T);
      });
    } catch {
      clearTimeout(timer);
      reject(new ApiError('NETWORK'));
    }
  });
}

export function requestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('');
}

export const liveApi: AuraApi = {
  today: (day = localDay()) => call('today', { day }),
  week: (day = localDay()) => call('week', { day }),
  addGoal: (title, key) => call('addGoal', { title, key }),
  archiveGoal: (id, key) => call('archiveGoal', { id, key }),
  checkin: (input, key) => call('checkin', { ...input, key }),
  confirmAction: (input, key) => call('confirmAction', { ...input, key }),
  setActionStatus: (id, status, key) => call('setActionStatus', { id, status, key }),
  setReminder: (id, enabled, key) => call('setReminder', { id, enabled, key }),
  deletionPreview: () => call('deletionPreview', {}),
  erase: confirmation => call('erase', { confirmation }),
};
