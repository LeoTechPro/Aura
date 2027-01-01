import { db, tasks, EndpointError } from 'sdk';
import { dispatch } from './dispatch.js';
import { DomainError } from './logic.js';

// The Telegram Serverless endpoint gateway verifies Mini App init data.
export function endpoint(name) {
  return async function (input, ctx) {
    try {
      return await dispatch(name, input, ctx, db, tasks);
    } catch (error) {
      // Never pass SQL errors, payloads, notes or Telegram details to clients or logs.
      const code = error instanceof DomainError ? error.code : 'UNAVAILABLE';
      throw new EndpointError('Aura could not complete this request.', { code });
    }
  };
}
