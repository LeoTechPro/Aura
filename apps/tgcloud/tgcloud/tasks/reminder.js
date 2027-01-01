import { api, db } from 'sdk';
import { MINI_APP_URL } from '../lib/config.js';
import { deliver } from '../lib/reminders.js';

export default async function (input, ctx) {
  await deliver(db, api, MINI_APP_URL, input, ctx);
}
