# Aura Site

Public mobile-first web companion to Aura. Current Site version includes a browser-local demo and two stateless MCP tools: status and planning a single next action. No Telegram account or personal record synchronization is implemented yet. The Telegram bot is the canonical v1 application at https://t.me/intAuraBot.

## Build
Node.js 24 and Bash, no dependencies:
```sh
npm run build
npm run validate
node --test scripts/test-site.mjs
```

Site hosting is configured for ChatGPT Sites in `.openai/hosting.json`. The app uses the platform's authenticated MCP caller context and does not store personal data or invoke paid model APIs. The public website can be used without sign-in. No secrets or personal workflows are included. License: Apache-2.0.
