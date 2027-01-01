import { api } from 'sdk';
import { MINI_APP_URL, GUEST_MODE } from '../lib/config.js';
import { createMessageHandler } from '../lib/message.js';

// Telegram Serverless delivers the Message payload directly, not the Update.
export default createMessageHandler({ api, appUrl: MINI_APP_URL, guest: GUEST_MODE });
