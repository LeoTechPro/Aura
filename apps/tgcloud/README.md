# Telegram Serverless deployment

Use the [Telegram Serverless documentation](https://core.telegram.org/bots/serverless/) and the pinned `@tgcloud/cli` version in this folder. Install the CLI with `npm ci --ignore-scripts`. Keep the Serverless credential in a private secret store. The runtime-provided `sdk.api` handles bot calls.

## Preparing a deployment

1. In a private deployment copy, confirm the intended bot and app ID, compare the live revision and check existing modules, webhook, schedules and assets. The CLI's `status` describes its local snapshot. Keep the revision check enabled when pushing.
2. Set `MINI_APP_URL` in the deployment copy of `tgcloud/lib/config.js` to the verified HTTPS root of this bot's Telegram Serverless Mini App. The public default deliberately has no destination. Run the [root build](../../README.md) with the matching public username.
3. Review `npx tgcloud migrate --local --dry-run` before applying schema changes. The initial schema declares one SQLite table with a uniqueness constraint and three indexes. Publish the reviewed schema first with `npx tgcloud push tgcloud/schema.js`, apply the reviewed additive changes with `npx tgcloud migrate --safe`, and verify with `npx tgcloud migrate --dry-run`. Do not automatically accept an unexpected database diff.
4. Review the complete module and static manifest, then deploy them together with `npx tgcloud push`. The static root is `dist`. No schedules are declared. Inspect `npx tgcloud webhook`, sync the message handler when required, and set the profile Mini App and chat menu to the same verified HTTPS URL.
5. Verify the served assets, rejection of unauthenticated API requests, private-chat commands, saved data across restarts, two-account isolation, weekly results, opt-in reminders and deletion. Administrative `run` accepts simulated context and can write to the real database. Never point fixtures at real users.

## Persistence and identity

Only `ctx.initData.user.id` from the Telegram endpoint gateway selects the owner. Unknown request fields are rejected. The SQLite service binds owner and values as parameters. A successful command appends its state and immutable receipt in one conditional insert. The latest per-owner sequence provides optimistic concurrency control. A retry of the same operation, key and normalized input reads its original response. Reusing the key with other data is rejected.

A reminder task carries just a receipt number and a random step ID. It derives the destination from the accepted row and claims it once, subject to cancellation, expiry, deletion and completion. No recurring broadcast is scheduled. Only the deployable `tgcloud/` folder and the static build belong in a release.
