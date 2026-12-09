# Copilot Instructions

Full project context lives in [`AGENTS.md`](../AGENTS.md) — read it first.

## Key rules
- This repo is ONLY the static Mini App; the bot lives in the separate private
  `BogdanGrigorian/botwheel` repository.
- Keep the app browser-safe: web-platform APIs (WebCrypto, CompressionStream,
  TextEncoder) plus the ONE vendored exception
  `vendor/argon2.umd.min.js` (Argon2 WASM, embedded, no CDN fetch).
- NEVER run `node`, `npm`, `npx`, `yarn`, `pnpm` or any JS/Node tooling.
  Verify JS by opening `index.html` in a browser.
- Keep `crypto-core.js` in sync with `CryptoCore.java` in the bot repo: same
  constants, algorithms and output formats.
- GitHub Pages deploys the repository root; bump the `?v=` cache-busting query
  in `index.html` whenever an asset changes.
