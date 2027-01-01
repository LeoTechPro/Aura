import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { AuraApi, Action, Checkin } from '../../../../packages/contracts/index';
import { handleMcp } from './index';

const day = '2027-01-01';
const createdAt = '2027-01-01T10:00:00.000Z';
const key = 'synthetic-request-001';
const suggestion = { goalId: null, text: 'Rest for 5 minutes', minutes: 5 };
function fixture(owner: string) {
  const calls: string[] = [];
  const service: AuraApi = {
    async today(requestDay = day) {
      calls.push('today');
      return { day: requestDay, goals: [{ id: owner, title: owner, active: true, createdAt }], checkin: null, suggestion, actions: [] };
    },
    async week() { calls.push('week'); return []; },
    async addGoal(title, requestKey) {
      calls.push(`goal:${requestKey}`); return { id: owner, title, active: true, createdAt };
    },
    async checkin(input, requestKey) {
      calls.push(`checkin:${requestKey}`);
      return { id: owner, day: input.day, mood: input.mood ?? null, energy: input.energy ?? null, note: input.note ?? null, createdAt } satisfies Checkin;
    },
    async confirmAction(input, requestKey) {
      const { custom, ...actionInput } = input;
      calls.push(`${custom ? 'confirm-custom' : 'confirm'}:${requestKey}`);
      return { ...actionInput, id: owner, status: 'pending', createdAt } satisfies Action;
    },
    async setActionStatus(id, status, requestKey) {
      calls.push(`status:${requestKey}`);
      if (id !== owner) throw new Error('restricted internal details');
      return { ...suggestion, id, status, day, createdAt } satisfies Action;
    },
  };
  return { calls, service };
}
async function usingClient<T>(service: AuraApi, scopes: string[], run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: 'aura-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL('https://aura.invalid/mcp'), {
    fetch: async (input, init) => handleMcp(new Request(input, init), service, scopes),
  });
  await client.connect(transport);
  try { return await run(client); } finally { await client.close(); }
}

describe('Aura MCP (stateless SDK protocol)', () => {
  it('initializes, lists typed tools, and reads only the bound account with read scope', async () => {
    const alice = fixture('synthetic-a');
    await usingClient(alice.service, ['aura:read'], async client => {
      const { tools } = await client.listTools();
      assert.equal(tools.length, 6);
      assert.equal(tools.every(tool => tool.outputSchema?.type === 'object'), true);
      const write = tools.find(t => t.name === 'aura_add_goal');
      assert.partialDeepStrictEqual(write?.annotations, { readOnlyHint: false, destructiveHint: false, openWorldHint: false });
      assert.deepEqual(write?._meta?.securitySchemes, [{ type: 'oauth2', scopes: ['aura:write'] }]);
      assert.equal(tools.find(t => t.name === 'aura_today')?.annotations?.readOnlyHint, true);
      const result = await client.callTool({ name: 'aura_today', arguments: {} });
      assert.partialDeepStrictEqual(result.structuredContent, { result: { day, goals: [{ id: 'synthetic-a' }] } });
      assert.deepEqual((await client.callTool({ name: 'aura_week', arguments: {} })).structuredContent, { result: [] });
      const denied = await client.callTool({ name: 'aura_add_goal', arguments: { title: 'goal', confirmed: true, idempotencyKey: key } });
      assert.equal(denied.isError, true);
      const deniedCustom = await client.callTool({ name: 'aura_confirm_action', arguments: { day, ...suggestion, custom: true, confirmed: true, idempotencyKey: key } });
      assert.equal(deniedCustom.isError, true);
    });
    assert.deepEqual(alice.calls, ['today', 'week']);
  });

  it('requires write scope, complete schema, and explicit confirmation; does not implicitly grant read', async () => {
    const alice = fixture('synthetic-a');
    await usingClient(alice.service, ['aura:write'], async client => {
      assert.equal((await client.callTool({ name: 'aura_today', arguments: {} })).isError, true);
      for (const args of [
        { title: 'goal', confirmed: false, idempotencyKey: key },
        { title: 'goal', idempotencyKey: key },
        { title: 'goal', confirmed: true },
        { title: 'goal', confirmed: true, idempotencyKey: key, userId: 'other' },
      ]) {
        assert.equal((await client.callTool({ name: 'aura_add_goal', arguments: args })).isError, true);
      }
      assert.equal((await client.callTool({ name: 'aura_checkin', arguments: { day: 'bad-date', confirmed: true, idempotencyKey: key } })).isError, true);
      assert.equal((await client.callTool({ name: 'aura_checkin', arguments: { day, mood: 'unrecognized', confirmed: true, idempotencyKey: key } })).isError, true);
      assert.equal((await client.callTool({ name: 'aura_confirm_action', arguments: { day, ...suggestion, custom: true, confirmed: false, idempotencyKey: key } })).isError, true);
      assert.equal((await client.callTool({ name: 'aura_confirm_action', arguments: { day, ...suggestion, custom: true, idempotencyKey: key } })).isError, true);
      assert.deepEqual(alice.calls, []);
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_add_goal', arguments: { title: 'goal', confirmed: true, idempotencyKey: key } })).structuredContent, { result: { title: 'goal' } });
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_checkin', arguments: { day, energy: 'low', confirmed: true, idempotencyKey: key } })).structuredContent, { result: { energy: 'low' } });
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_confirm_action', arguments: { day, ...suggestion, confirmed: true, idempotencyKey: key } })).structuredContent, { result: { status: 'pending' } });
      const personalized = { goalId: null, text: 'Write one sentence', minutes: 3 };
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_confirm_action', arguments: { day, ...personalized, custom: true, confirmed: true, idempotencyKey: key + '-custom' } })).structuredContent, { result: { ...personalized, status: 'pending' } });
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_set_action_status', arguments: { id: 'synthetic-a', status: 'done', confirmed: true, idempotencyKey: key } })).structuredContent, { result: { status: 'done' } });
    });
    assert.deepEqual(alice.calls, [`goal:${key}`, `checkin:${key}`, `confirm:${key}`, `confirm-custom:${key}-custom`, `status:${key}`]);
  });

  it('separates request services and rejects attempted account injection and generic errors', async () => {
    const a = fixture('synthetic-a'); const b = fixture('synthetic-b');
    await usingClient(a.service, ['aura:read', 'aura:write'], async client => {
      assert.equal((await client.callTool({ name: 'aura_today', arguments: { userId: 'synthetic-b' } })).isError, true);
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_today', arguments: {} })).structuredContent, { result: { goals: [{ id: 'synthetic-a' }] } });
      const denied = await client.callTool({ name: 'aura_set_action_status', arguments: { id: 'synthetic-b', status: 'done', confirmed: true, idempotencyKey: key } });
      assert.equal(denied.isError, true);
      assert.equal(JSON.stringify(denied).includes('restricted internal details'), false);
    });
    await usingClient(b.service, ['aura:read'], async client => {
      assert.partialDeepStrictEqual((await client.callTool({ name: 'aura_today', arguments: {} })).structuredContent, { result: { goals: [{ id: 'synthetic-b' }] } });
    });
    await usingClient(a.service, [], async client => {
      assert.equal((await client.callTool({ name: 'aura_today', arguments: {} })).isError, true);
    });
    assert.deepEqual(a.calls, ['today', `status:${key}`]);
    assert.deepEqual(b.calls, ['today']);
  });
});
