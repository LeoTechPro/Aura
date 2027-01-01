// Pure helpers plus the SDK dependency boundary. This module does not use any
// Node APIs, persistence, network calls or personal data beyond the reply ID.
export function parseCommand(text) {
  if (typeof text !== 'string') return null;
  if (text === '/help') return 'help';
  // Telegram may supply an optional start parameter. It is ignored, never used
  // as a URL, identity, authorization, prompt, or message content.
  if (text === '/start' || /^\/start [A-Za-z0-9_-]{1,64}$(?![\s\S])/.test(text)) return 'start';
  return null;
}

export function validateAppUrl(value) {
  // This deployment uses the root of one shared SPA. Restrict its public URL to
  // an HTTPS DNS origin, with no userinfo, explicit port, path, query or fragment.
  // Validate using ordinary JS only (the runtime need not expose the Web URL API).
  if (typeof value !== 'string' || value.length > 263 || value !== value.trim()) return null;
  const match = /^https:\/\/([a-z0-9.-]+)\/?$/i.exec(value);
  if (!match) return null;
  const host = match[1];
  const labels = host.split('.');
  if (host.length > 253 || labels.length < 2 || !/^[a-z]{2,63}$|^xn--[a-z0-9-]{1,59}$/i.test(labels[labels.length - 1])) return null;
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
  // Deliberately do not claim DNS ownership/TLS verification from syntax. That
  // verification is an explicit release gate carried out by the deploy operator.
  return `https://${host.toLowerCase()}/`;
}

function privateChatId(message) {
  const id = message?.chat?.id;
  if (message?.chat?.type !== 'private' || !Number.isSafeInteger(id) || id <= 0) return null;
  if (message?.from?.id !== id || message?.from?.is_bot !== false) return null;
  return id;
}

export function createMessageHandler({ api, appUrl, guest = false }) {
  const url = validateAppUrl(appUrl);
  return async function handleMessage(message) {
    const chatId = privateChatId(message);
    if (chatId === null) return;
    const command = parseCommand(message.text);
    if (command === null) return;
    if (!url) {
      await api.sendMessage({ chat_id: chatId, text: 'Aura пока недоступна. Попробуйте позже.' });
      return;
    }
    const text = command === 'start'
      ? 'Aura поможет выбрать один посильный шаг к вашей цели. Откройте приложение, чтобы начать.'
      : 'В Aura можно отметить своё состояние, выбрать цель и следующий шаг, затем отметить результат.';
    await api.sendMessage({
      chat_id: chatId,
      text: guest ? text + '\n\nСейчас доступен гостевой режим без входа. Записи исчезнут при закрытии или обновлении страницы.' : text,
      reply_markup: {
        inline_keyboard: [[{ text: 'Открыть Aura', web_app: { url } }]],
      },
    });
  };
}
