import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMessageHandler, parseCommand, validateAppUrl } from '../tgcloud/lib/message.js';
import { MINI_APP_URL } from '../tgcloud/lib/config.js';

const appUrl = 'https://aura.example.org/';
const privateMessage = (text) => ({
  chat: { type: 'private', id: 100 },
  from: { id: 100, is_bot: false },
  text,
});
function fixture(url = appUrl) {
  const calls = [];
  const api = { async sendMessage(params) { calls.push(params); } };
  return { calls, handler: createMessageHandler({ api, appUrl: url }) };
}

test('both supported commands open the same configured Mini App in a private chat', async () => {
  const { calls, handler } = fixture();
  await handler(privateMessage('/start'));
  await handler(privateMessage('/help'));
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.chat_id, 100);
    assert.deepEqual(call.reply_markup, {
      inline_keyboard: [[{ text: 'Открыть Aura', web_app: { url: appUrl } }]],
    });
    assert.ok(typeof call.text === 'string');
    assert.equal(call.parse_mode, undefined);
  }
  assert.notEqual(calls[0].text, calls[1].text);
});

test('guest launch explains the lifetime of entries before opening the Mini App', async () => {
  const calls = [];
  const handler = createMessageHandler({ appUrl, guest: true, api: { async sendMessage(payload) { calls.push(payload); } } });
  for (const command of ['/start', '/help']) {
    await handler(privateMessage(command));
    const reply = calls.at(-1);
    assert.match(reply.text, /гостевой режим/);
    assert.match(reply.text, /исчезнут/);
    assert.equal(reply.reply_markup.inline_keyboard[0][0].web_app.url, appUrl);
  }
  assert.equal(calls.length, 2);
});

test('only recognised commands are processed; start payload never affects URL or text', async () => {
  const { calls, handler } = fixture();
  const payload = 'opaque-payload_123';
  assert.equal(parseCommand('/start'), 'start');
  assert.equal(parseCommand(`/start ${payload}`), 'start');
  assert.equal(parseCommand('/help'), 'help');
  for (const text of ['/starting', '/help me', '/start https://attacker.example', '/start\nextra', '/start@OtherBot', '/START', 'hello', '', undefined, 1]) {
    assert.equal(parseCommand(text), null);
    await handler(privateMessage(text));
  }
  assert.equal(calls.length, 0);
  await handler(privateMessage(`/start ${payload}`));
  assert.equal(calls.length, 1);
  assert.ok(!JSON.stringify(calls).includes(payload));
  assert.equal(calls[0].reply_markup.inline_keyboard[0][0].web_app.url, appUrl);
});

test('group, channel, malformed and bot-originated messages are ignored', async () => {
  const { calls, handler } = fixture();
  for (const bad of [null, {}, { chat: { type: 'group', id: -20 }, from: { id: 100 }, text: '/start' },
    { chat: { type: 'channel', id: -20 }, text: '/help' },
    { ...privateMessage('/start'), from: { id: 101, is_bot: false } },
    { ...privateMessage('/start'), from: { id: 100, is_bot: true } },
    { ...privateMessage('/start'), chat: { type: 'private', id: '100' } },
    { ...privateMessage('/start'), chat: { type: 'private', id: Number.MAX_SAFE_INTEGER + 1 } },
  ]) await handler(bad);
  assert.equal(calls.length, 0);
});

test('deployment config is unconfigured by default; unsafe/missing URL has no launch button', async () => {
  assert.equal(MINI_APP_URL, null);
  assert.equal(validateAppUrl(appUrl), appUrl);
  assert.equal(validateAppUrl('https://aura.example.org'), appUrl);
  for (const url of [null, undefined, {}, '', 'http://aura.example.org', 'https://localhost',
    'https://127.0.0.1', 'https://user@aura.example.org/', 'https://aura.example.org?token=secret',
    'https://aura.example.org/#secret', 'https://aura.example.org/other-path', 'https://aura.example.org:443/',
    'https://aura.example.org/\n', 'https://aura.example.org\\@evil.example', 'https://-aura.example.org/']) {
    assert.equal(validateAppUrl(url), null);
    const { calls, handler } = fixture(url === undefined ? null : url);
    await handler(privateMessage('/start'));
    await handler(privateMessage('/help'));
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.reply_markup === undefined));
    assert.ok(calls.every((call) => !call.text.includes('https://')));
  }
});

test('SDK failure propagates once; no retry or unsolicited secondary message', async () => {
  let attempts = 0;
  const failure = new Error('synthetic SDK exception');
  const handler = createMessageHandler({ appUrl, api: { async sendMessage() { attempts++; throw failure; } } });
  await assert.rejects(handler(privateMessage('/start')), (error) => error === failure);
  assert.equal(attempts, 1);
});
