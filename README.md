# Botwheel Mini App

The Telegram Mini App UI for **Botwheel Vault** — a server-less credentials
manager. Static files only: everything is decrypted in the browser with the
user's passphrase, nothing is sent to any server except the opaque encrypted
records handed back through the Telegram chat.

The Telegram bot and tooling live in the private repository
[`BogdanGrigorian/botwheel`](https://github.com/BogdanGrigorian/botwheel).

## Files

| File | Purpose |
|---|---|
| `index.html` | Mini App UI (Telegram WebApp SDK + lock/main/details screens). |
| `app.js` | Bootstrap: build version, Telegram setup, start the screens. |
| `core.js` | Platform layer (`AppCore`): Telegram send/copy/confirm, save panel, pending queue, formatting helpers. |
| `shell.js` | App chrome (`AppShell`): which screen is visible, edge arrows, swipe, BackButton, theme. |
| `vault.js` | Vault UI (`Vault`): lock screen, list, details, editor, local cache. |
| `events-ui.js` | Events UI (`EventsUI`): list, event details, editor, reminders, events cache. |
| `date-picker.js` | Tap-only date picker (`DatePicker`) used by the event editor. |
| `crypto-core.js` | Crypto core: Argon2id (WASM) / PBKDF2 → AES-256-GCM + gzip. |
| `events.js` | Event tracker data layer (`EventsCore`): separate `EVT1` database, recurrence, local cache. |
| `vendor/argon2.umd.min.js` | Vendored Argon2 WASM (hash-wasm, MIT), loaded lazily. |
| `style.css` | Styling. |

## Event tracker

Birthdays and other repeating events live in a **separate database file**
(`EVT1:`), never in the passwords vault. The bot stores it as `events.txt`;
the Mini App reads it from the cached copy, the clipboard or a pasted string,
and sends small `EVU1:` updates back through the chat. The file is plain text
(not encrypted) by design, so the Events screen works from the lock screen
without the vault password.

- Swipe left (or tap the right chevron) to open Events; swipe right to return.
- Repeats: yearly (with age), monthly, weekly, daily, one-time.
- Until the bot ships the events endpoint, paste the `EVT1:` file into the
  Events screen and copy the `EVU1:` update into the chat manually.

## Crypto

- Browser-safe code only: WebCrypto, `CompressionStream`, `TextEncoder/Decoder`.
- The single non-web-platform dependency is the vendored Argon2 WASM
  (`vendor/argon2.umd.min.js`, MIT, embedded WASM — no CDN fetch).
- `crypto-core.js` is a 1:1 counterpart of `CryptoCore.java` in the bot repo:
  same constants, algorithms and output formats. **Change one, update the other.**

## Deploy

Pushing to `main` publishes the repository root to GitHub Pages via
`.github/workflows/deploy-pages.yml`.

Live at: <https://bogdangrigorian.github.io/botwheel-miniapp/>

One-time setup: repo **Settings → Pages → Source: GitHub Actions**.

## Local preview

Open `index.html` directly in a browser — no build step and no tooling needed.
Outside Telegram the WebApp SDK is absent, so the app falls back to manual
`VUP1:` payload copy/paste.

## Cache busting

GitHub Pages caches aggressively. Bump the `?v=` query on every file in
`index.html` whose content changed (`style.css`, `crypto-core.js`, `events.js`,
`core.js`, `shell.js`, `vault.js`, `events-ui.js`, `date-picker.js`, `app.js`).

## License

Vendored Argon2 WASM: `vendor/argon2.umd.min.js` — hash-wasm, MIT
(© Dani Biro).
