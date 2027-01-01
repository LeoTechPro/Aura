# Aura: Telegram Serverless bot adapter

This adapter responds to `/start` and `/help` in a private bot conversation. Both responses use an inline Telegram `web_app` button opening the same Aura SPA served over HTTPS. A valid optional `/start` parameter is ignored (not echoed or forwarded). Other messages, commands with a bot-name suffix, groups and channels are ignored. The handler never stores diary entries, goals, actions, user profiles, language, health information or conversation history. It makes no outbound HTTP or inference calls. There are deliberately no reminder tasks or schedules in this MVP; enabling them requires an explicit in-app opt-in and a later reviewed design.

The shared web/Mini App and its canonical API, D1 data and MCP endpoints are hosted by the Cloudflare Worker. Telegram Serverless is only the bot adapter; its own endpoints, if added in the future, would require a signed Mini App caller and must not serve as standalone Web/MCP endpoints. There is no second database here.

## Offline development

Node 18+; CLI pinned to official `@tgcloud/cli` 0.3.0 as a **development-only** dependency. From this folder, install the locked development dependencies:

```sh
npm ci --ignore-scripts
npm test
```

The tests do not need an installed CLI, Telegram account, network or credentials. They exercise pure helpers and the real handler with an injected, synthetic `sdk` module. The runtime entrypoint is `tgcloud/handlers/message.js`, which imports the platform-provided `sdk`, not Node packages. No code in `tests/` is part of the deployable module tree.

## Optional static guest build

Run `npm run build:guest` from the repository root. This is a separate build of the same interface that starts empty and keeps entries only in page memory. It never authenticates, stores data on Telegram or calls an API. The normal Worker build remains the only account-backed service.

To serve this build, use `guest.example.json` as `tgcloud.jsonc` in a deployment copy. Check the target app, modules, static files and schedules first. Deploy only the `dist/` target, verify its HTTPS origin and content, then set `MINI_APP_URL` to that origin and `GUEST_MODE` to `true` in the deployment copy. A targeted push of the three bot modules leaves static content and schedules alone. For the account-backed build, use the Worker origin and the default `GUEST_MODE = false`. Never publish the deployment copy or local credentials.

## Deployment gates for the account service

1. Confirm a dedicated, developer-authorized Aura bot and review the Cloudflare Worker deployment, D1, Mini App authentication and standalone Web/MCP release criteria. Do not use an existing unrelated bot or user account. Confirm no existing remote modules or scheduled jobs that could conflict with this deployment. No deployment until explicitly approved.
2. Verify ownership and actual TLS validity of the shared production SPA's DNS origin, confirm it serves Aura at `/` without cross-origin redirects, and configure the bot's Mini App / approved domain in Telegram. `tgcloud/lib/config.js` currently exports `MINI_APP_URL = null`. In a reviewed local deployment copy only, replace it with that verified public HTTPS origin (no userinfo, explicit port, path other than `/`, query or fragment). Keep the generic null config in public source; don't commit deployment-specific edits. An unconfigured or invalid origin yields a reply without any launch button. The syntax check is not a DNS/TLS check.
3. Keep Telegram bot-management credentials in the official CLI's local authentication mechanism. Never paste them into source, a command being recorded, the browser bundle or this README. Do not use a Telegram Serverless CLI token to authenticate API requests at runtime. Do not store CLI state (`.tgcloud/`) or credentials in the repository. Cloudflare auth secrets belong exclusively to that service's documented bindings.
4. From the local deployment copy in this folder, review the official CLI version and command usage (`npx tgcloud --version`, `npx tgcloud --help`), run local `npm test`, and review the complete module/schedule set. Only after explicit authorization and confirmation of the correct bot, use `npx tgcloud login` with the official credential mechanism, inspect `npx tgcloud status` and `npx tgcloud diff` before `npx tgcloud push`. Full pushes can remove remote modules absent from local source. This config deliberately omits static and schedules (does not manage them). Do not run `tgcloud init` here or add its generated instructions to public source. No database migration or webhook sync is required by this adapter; do not run them implicitly.
5. After approved deployment, use a test bot and synthetic test user to verify `/start`, `/help`, the inline Mini App button, actual signed `initData` authentication against the canonical API, opening the same SPA from a standalone browser, and error handling. Do not post real personal data or send unsolicited messages. If any gate fails, stop and investigate without enabling reminders, acquiring paid credits or silently switching services.

Verify cloud runtime execution, deployed modules, webhook, actual bot interactions, the Mini App URL, signed on-device login and TLS separately for every release. Offline tests alone cannot establish their status.
