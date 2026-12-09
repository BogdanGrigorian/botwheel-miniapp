# AGENTS.md — Project Context

Public repository: the **Telegram Mini App** of Botwheel Vault (static UI,
GitHub Pages). The Telegram bot + tools live in the private repo
`BogdanGrigorian/botwheel`.

## What this app is
A server-less credentials manager UI. The bot stores one encrypted record per
row and hands the whole vault back as a `.txt` container
(`VLT3:<base64url(header || gzip(records))>.<8-hex-revision>`). The Mini App
decrypts every record in the browser with the user's passphrase and sends small
`VUP1:` messages back through the chat on create / update / delete.

## Rules
- Browser-safe code only: WebCrypto, `CompressionStream`, `TextEncoder/Decoder`.
  The ONE approved exception is the vendored Argon2 WASM
  (`vendor/argon2.umd.min.js`, MIT, embedded — no CDN fetch).
- NEVER run `node`, `npm`, `npx`, `yarn`, `pnpm` or any JS runtime tooling.
  Verify by opening `index.html` in a browser.
- `crypto-core.js` must stay in sync with `CryptoCore.java` in the bot repo —
  same constants, algorithms and output formats.
- Keep `crypto-core.js` in browser-safe ES5.
- Bump the `?v=` cache-busting query in `index.html` for every changed asset.

## Formats (must match the bot)
- Record plaintext (canonical): `{"n":…,"u":…,"o":…,"l":…,"e":…,"p":…}`.
- Record cipher: `r1.<base64url(iv || ct || tag)>` (AES-256-GCM).
- Header: `base64url(id(1) || p1(4) || p2(4) || p3(4) || salt(16))`, little-endian.
- Update payload: `VUP1:<headerB64>` + `add:<id>:<r1.…>` / `del:<id>` lines +
  optional last `note: <text>` line.
