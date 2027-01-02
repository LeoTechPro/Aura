# Aura

Aura is a mobile-first Telegram Mini App for choosing one achievable step. Add up to three active goals, save a short check-in, choose a suggested or custom step, then mark the outcome. The weekly view shows the last seven calendar days.

Telegram Serverless hosts the bot, Mini App, endpoints, SQLite database and opt-in reminder task. The only client API is `Telegram.WebApp.Serverless.call`. A regular browser shows a link back to Telegram. Suggestions follow simple energy-based rules and require no model or external service.

## Development

Use Node.js 24+ and npm. From the repository root, run

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
VITE_BOT_USERNAME=ExampleBot npm run build
```

The build produces `apps/tgcloud/dist`. The public bot username, without `@`, enables the Telegram launch link. Never put secrets in Vite environment variables.

### Mobile UI tests

Serve the build on a loopback address, for example with `python3 -m http.server 4179 --bind 127.0.0.1 --directory apps/tgcloud/dist`. In another terminal run `npm run test:ui` with a Playwright Chromium installation or set `AURA_CHROMIUM` to an installed Chromium executable. Optional variables include `AURA_WIDTH=390` and `AURA_REAL_SDK=1`. The latter loads the official Telegram script. All endpoint traffic is intercepted for a local SQLite fixture with two synthetic identities. No test creates an account or sends a Telegram message.

See [Telegram deployment](apps/tgcloud/README.md) and [product and data handling](docs/product.md).

## License

The source code is covered by [LICENSE](LICENSE). The four original intData Display web fonts by Leonid Kokorev have a separate [intData Font License 1.0](apps/web/public/fonts/intData-Font-License-1.0-0.1.4.txt). Keep this license, the original attribution and the visible [intdata.pro](https://intdata.pro/) credit when serving the fonts. The Aura theme uses the intData Design 1.3.0 semantic tokens with a custom light and dark palette.

## Attribution

Developed by [Leonid Kokorev](https://leonid.pro), creator of [intData](https://intdata.pro). See [NOTICE](NOTICE).
