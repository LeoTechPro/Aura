import assert from 'node:assert/strict';
import handleMessage from '../../tgcloud/handlers/message.js';
import { calls } from './sdk.js';

// Exercise the real default-export runtime entrypoint with Message, not Update.
const message = { text: '/start', chat: { id: 101, type: 'private' }, from: { id: 101, is_bot: false } };
await handleMessage(message, { update: { update_id: 123, message } });
await handleMessage({ ...message, text: '/help' });
await handleMessage({ message }); // The Update envelope is not a Message.
await handleMessage({ ...message, chat: { id: -10, type: 'group' } });
assert.equal(calls.length, 2);
for (const call of calls) {
  assert.equal(call.chat_id, 101);
  assert.deepEqual(call.reply_markup, {
    inline_keyboard: [[{ text: 'Открыть Aura', web_app: { url: 'https://aura.example.org/' } }]],
  });
}
