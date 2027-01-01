# Aura

A calm, open-source, mobile-first companion for focus and meaningful progress. One question at a time; one actionable next step; a week of observations without penalties for missing days.

## First vertical slice

- Browser and Telegram Mini App share a single responsive React UI.
- Short check-in (mood, energy, optional note) with skip/back/early save.
- Up to three active goals, a deterministic next-step suggestion, optional personalized action after explicit confirmation, completion or skip, and seven-day rhythm.
- A single owner-scoped Cloudflare Worker + D1 data store. Telegram Serverless handles the bot entry point; no second data store.
- Six OAuth-authorized MCP tools. The user can connect from their own ChatGPT account; Aura never calls a paid AI endpoint. The app works without a model.

## Local development

Node 24+, npm. All repository files are product-only; no other checkout is required.

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npm run build
npm run worker:dry-run
npm run test:worker
```

`npm run dev` serves the UI locally. Use **Попробовать демо** (Try demo) or **Открыть синтетическое демо** (Open synthetic demo): the explicit sample session is in memory only, resets on exit or refresh, and is never a substitute for real authentication. The demo does not make model requests. `npm run test:worker` runs a fully synthetic local Workerd/D1/KV flow including two users, OAuth consent, and MCP calls. For browser QA, install a compatible Playwright Chromium in your development environment and run `node apps/web/qa-ui.mjs` with `AURA_WEB_URL` pointing at the local preview. The fixtures do not access a real Telegram account.

## Guest build

`npm run build:guest` builds the same UI into `apps/tgcloud/dist` for static hosting. It starts with no records and applies the same deterministic suggestion rules as the Worker. Closing, refreshing, or clearing the page discards all entries. No login, persistent storage, sync or MCP is available in this mode. The normal build never enters it automatically. See [the adapter guide](apps/tgcloud/README.md) for deployment settings.

## Deployment gates for the account service

- Create your own **Free** Cloudflare Worker, D1 database and OAuth KV namespace; replace the intentionally invalid development placeholders in `wrangler.jsonc`. Free D1 currently permits 500 MB per database and 5 GB across the account. No paid upgrade or paid inference fallback is configured. Check current provider quotas before deploying.
- Register the HTTPS URL and callback with the Telegram Login Widget in BotFather. Configure `APP_ORIGIN` as that exact HTTPS origin, the verified public `TELEGRAM_BOT_ID` and `TELEGRAM_CLIENT_ID`, and set the separate `TELEGRAM_CLIENT_SECRET` through the platform's secret management. No phone permission is requested. Never write these secrets into source or fixtures. Mini App login uses Telegram's documented public-key validation rather than trusting browser-supplied identity.
- Apply migrations to a fresh local/staging database first. Check real owner access, Telegram WebView/session behavior, OAuth revoke/consent and independent accounts. Verify privacy policy, data export/deletion and quota handling before accepting real people. Logs must not contain requests or private records.
- For Telegram Serverless, use `apps/tgcloud/README.md`. Configure only the common verified HTTPS app URL. Deployment access token belongs in a private environment, separate from the bot token and from OIDC credentials. Do not copy credentials into bot modules. CLI `webhook` (without `sync`) inspects live status.
- For the ChatGPT plugin, see `plugins/aura/README.md`; the manifest has deliberately invalid example URLs until a real OAuth HTTPS endpoint is ready. Register/validate the deployment and publish separately. Use the user's ChatGPT model session via MCP; the product does not pay for inference. No provider API key is required.

## Data and scope

The service uses verified Telegram user identifiers to scope data; the model cannot pass account IDs in tool arguments. Read and write MCP scopes are independent. Mutations use idempotency keys and user confirmation. Missing check-ins are not zero scores. The current slice is not medical advice, a food tracker, or a full task manager; production account/data lifecycle and actual integration acceptance remain separate gates.

License: Apache-2.0.
