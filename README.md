# Aura Site

Public mobile-first web companion to Aura. Current Site version includes a browser-local demo and two stateless MCP tools: status and planning a single next action. No Telegram account or personal record synchronization is implemented yet. The Telegram bot is the canonical v1 application at https://t.me/intAuraBot.

## Build
Node.js 24 and Bash, no dependencies:
```sh
npm run build
npm run validate
npm test
```

Site hosting is configured for ChatGPT Sites in `.openai/hosting.json`. The app uses the platform's authenticated MCP caller context and does not store personal data or invoke paid model APIs. The public website can be used without sign-in. No secrets or personal workflows are included. License: Apache-2.0.

## Aura appearance
The shared `assets/aura-theme.css` maps intData Design 1.3.0 semantic tokens (geometry, scale, timing, controls) to an independent violet Aura palette, with Modern glass. The Site follows the device initially. One sun or moon button switches between day and night. Switching back to the current device theme restores automatic mode. Storage contains only the chosen appearance override. The proprietary full intData Design package and private project materials are not distributed. The four WOFF2 assets are redistributed under the separate intData Font License 1.0 (0.1.4); retain attribution and license. Apache-2.0 covers Aura source, not the fonts.
