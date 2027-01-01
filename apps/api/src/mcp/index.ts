import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { AuraApi } from '../../../../packages/contracts/index';
import { DomainError } from '../domain/logic';

const READ = 'aura:read';
const WRITE = 'aura:write';
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !value.startsWith('0000-') && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Use a valid YYYY-MM-DD date.');
const nonemptyText = (limit: number) => z.string().refine(value => value.trim().length > 0 && Array.from(value.trim()).length <= limit && !value.includes('\0'), `Use 1–${limit} characters.`);
const mood = z.enum(['low', 'uneasy', 'neutral', 'good', 'great']);
const energy = z.enum(['low', 'medium', 'high']);
const actionStatus = z.enum(['pending', 'done', 'skipped']);
const counts = z.number().int().nonnegative();
const goal = z.object({ id: z.string(), title: z.string(), active: z.boolean(), createdAt: z.string() });
const checkin = z.object({ id: z.string(), day, mood: mood.nullable(), energy: energy.nullable(), note: z.string().nullable(), createdAt: z.string() });
const suggestion = z.object({ goalId: z.string().nullable(), text: z.string(), minutes: z.number().int() });
const action = suggestion.extend({ id: z.string(), day, status: actionStatus, createdAt: z.string() });
const daySummary = z.object({ day, mood: mood.nullable(), energy: energy.nullable(), checkinCount: counts, doneCount: counts, skippedCount: counts, pendingCount: counts });
const today = z.object({ day, goals: z.array(goal), checkin: checkin.nullable(), suggestion, actions: z.array(action) });
const confirmedMutation = {
  confirmed: z.literal(true).describe('True only after the user explicitly confirms this exact mutation, not merely because the model suggested it.'),
  idempotencyKey: z.string().regex(/^[\x21-\x7e]{1,128}$/).describe('A unique key for this confirmed mutation. Reuse the same key on retry.'),
};
const dayInput = z.strictObject({ day: day.optional().describe('Calendar day YYYY-MM-DD. Defaults to the current UTC day if omitted.') });

function annotations(readOnly: boolean, destructive = false) {
  return { readOnlyHint: readOnly, destructiveHint: destructive, idempotentHint: true, openWorldHint: false };
}
function scopeMeta(scope: string) {
  return { securitySchemes: [{ type: 'oauth2', scopes: [scope] }] };
}
function ok<T>(value: T): CallToolResult {
  const result = { result: value };
  return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
}
function failure(message: string, scope?: string, resourceMetadata?: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
    ...(scope && resourceMetadata ? { _meta: { 'mcp/www_authenticate': [`Bearer resource_metadata="${resourceMetadata}", error="insufficient_scope", error_description="Permission required", scope="${scope}"`] } } : {}),
  };
}

/**
 * The route MUST be behind the Worker OAuth provider: the caller passes a domain
 * service already bound to the verified subject of the bearer token and that
 * token's verified scopes. This function never accepts account IDs or credentials
 * from tool arguments, nor implements an independent auth or inference path.
 *
 * Stateless Streamable HTTP with terminal JSON responses. GET streaming and
 * session termination are not required when no MCP session exists; return 405.
 */
export async function handleMcp(request: Request, service: AuraApi, scopes: readonly string[]): Promise<Response> {
  // The upstream OAuth route also validates the configured host and allowed Origin.
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { Allow: 'POST' } });
  const verifiedScopes = new Set(scopes);
  const resourceMetadata = new URL('/.well-known/oauth-protected-resource/mcp', request.url).href;
  const authorize = async <T>(scope: string, work: () => Promise<T>): Promise<CallToolResult> => {
    if (!verifiedScopes.has(scope)) return failure(`Permission required: ${scope}. No operation was performed.`, scope, resourceMetadata);
    try { return ok(await work()); } catch (error) {
      // Only include allowlisted domain errors; arbitrary internal errors may contain private data.
      const safeErrors: Record<string, string> = {
        INVALID_INPUT: 'Invalid input. Check the date, text, or check-in answers.',
        GOAL_LIMIT: 'At most three active goals are allowed.',
        SUGGESTION_CHANGED: 'The suggestion has changed. Read the current suggestion and confirm it again.',
        GOAL_NOT_FOUND: 'Goal not found or inactive.',
        ACTION_NOT_FOUND: 'Action not found.',
        ACTION_ALREADY_RESOLVED: 'This action is already resolved.',
        IDEMPOTENCY_CONFLICT: 'This key was already used with a different payload.',
      };
      const safe = error instanceof DomainError ? safeErrors[error.code] : undefined;
      return failure(safe ?? (scope === WRITE
        ? 'Aura could not confirm the save outcome. Read the current state before retrying; reuse the original idempotency key.'
        : 'Aura could not read this information.'));
    }
  };
  const server = new McpServer({ name: 'aura', version: '0.1.0' });
  server.registerTool('aura_today', {
    title: 'Read Aura for a day',
    description: 'Read a day’s saved check-in, active goals, suggested next action and saved actions for the connected Aura account. Does not select or save a suggestion.',
    inputSchema: dayInput,
    outputSchema: z.object({ result: today }),
    annotations: annotations(true), _meta: scopeMeta(READ),
  }, ({ day }) => authorize(READ, () => service.today(day)));
  server.registerTool('aura_week', {
    title: 'Read seven days in Aura',
    description: 'Read the connected account’s seven-day summary ending on the given day. Zero check-ins mean a missing check-in, not a low mood or energy score.',
    inputSchema: dayInput,
    outputSchema: z.object({ result: z.array(daySummary) }),
    annotations: annotations(true), _meta: scopeMeta(READ),
  }, ({ day }) => authorize(READ, () => service.week(day)));
  server.registerTool('aura_add_goal', {
    title: 'Add a confirmed Aura goal',
    description: 'Add one active goal after the user explicitly confirms its exact title. Never call solely because a goal was suggested. The connected account can have at most three active goals.',
    inputSchema: z.strictObject({ title: nonemptyText(120), ...confirmedMutation }),
    outputSchema: z.object({ result: goal }),
    annotations: annotations(false), _meta: scopeMeta(WRITE),
  }, ({ title, idempotencyKey }) => authorize(WRITE, () => service.addGoal(title, idempotencyKey)));
  server.registerTool('aura_checkin', {
    title: 'Save a confirmed Aura check-in',
    description: 'Record explicitly confirmed answers about mood, energy or an optional note. Never infer answers from chat or save them without consent; leave skipped answers null or omitted.',
    inputSchema: z.strictObject({ day, mood: mood.nullable().optional(), energy: energy.nullable().optional(), note: z.string().max(500).nullable().optional(), ...confirmedMutation }),
    outputSchema: z.object({ result: checkin }),
    annotations: annotations(false), _meta: scopeMeta(WRITE),
  }, ({ day, mood, energy, note, idempotencyKey }) => authorize(WRITE, () => service.checkin({ day, mood, energy, note }, idempotencyKey)));
  server.registerTool('aura_confirm_action', {
    title: 'Save a confirmed Aura next action',
    description: 'Save the current Aura suggestion, or a proposed personalized next step with custom:true, only after the user selects or explicitly confirms its exact text, duration and goal. Proposing or reading a suggestion never saves it.',
    inputSchema: z.strictObject({ day, goalId: nonemptyText(128).nullable(), text: nonemptyText(240), minutes: z.number().int().min(1).max(60), custom: z.literal(true).optional().describe('Set true only for a personalized next step proposed to and explicitly confirmed by the user; omit to select Aura’s current deterministic suggestion.'), ...confirmedMutation }),
    outputSchema: z.object({ result: action }),
    annotations: annotations(false), _meta: scopeMeta(WRITE),
  }, ({ day, goalId, text, minutes, custom, idempotencyKey }) => authorize(WRITE, () => service.confirmAction({ day, goalId, text, minutes, ...(custom ? { custom } : {}) }, idempotencyKey)));
  server.registerTool('aura_set_action_status', {
    title: 'Mark a confirmed Aura action done or skipped',
    description: 'Resolve a pending action as done or skipped only when the user explicitly confirms the status. Resolution is final for this action. Do not infer completion.',
    inputSchema: z.strictObject({ id: nonemptyText(128).describe('Saved action ID from the connected account.'), status: z.enum(['done', 'skipped']), ...confirmedMutation }),
    outputSchema: z.object({ result: action }),
    annotations: annotations(false, true), _meta: scopeMeta(WRITE),
  }, ({ id, status, idempotencyKey }) => authorize(WRITE, () => service.setActionStatus(id, status, idempotencyKey)));

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(request);
    // Per-user private data is never cacheable, even on JSON-RPC errors.
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    return new Response(response.body, { status: response.status, headers });
  } finally { await server.close(); }
}
