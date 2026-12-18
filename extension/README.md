# Claude Usage Reticle Extension

Manifest V3 browser extension package for Chrome, Chromium, Edge, Brave, and Firefox.

## Scope

- The content script is declared on the provider hosts listed in `manifest.json`
  (`claude.ai`, `chatgpt.com/codex/*`, `z.ai/manage-apikey/*`,
  `platform.minimax.io/console/usage*`, `platform.minimax.io/user-center/*`,
  `gemini.google.com/usage`). Each handler then checks the current path and DOM
  before doing anything, so the script exits without reading page text unless it
  is on a usage page.
- No `host_permissions`. No broad matches such as `<all_urls>`.
- `permissions` contains `storage` only.
- No data collection and no network requests: the shipped JavaScript contains no
  `fetch`, `XMLHttpRequest`, `WebSocket` or `sendBeacon` call, and
  `scripts/pack-stores.mjs` fails the build if one appears.
- Extension settings are stored in extension `storage.local` under
  `claudeUsageReticleExtensionSettings`.
- The toolbar badge shows `ON` after the content script activates on a usage page.
- The popup controls enable/disable state and custom budget-window settings.

## Background script: one file, two manifests

Chrome and Firefox disagree about how an MV3 background is declared:

| Browser | Key used | Notes |
|---|---|---|
| Chrome / Edge / Brave | `background.service_worker` | `background.scripts` is MV2-only; Chrome ignores it from 121 and refuses to load an MV3 extension that declares it before that. |
| Firefox | `background.scripts` | Firefox does not support `background.service_worker` (bug 1573659); its MV3 background is a non-persistent event page. |

`manifest.json` therefore declares **both** keys pointing at `background.js`,
which is the cross-browser pattern MDN recommends and is what makes an unpacked
install work in either browser. Each store package then ships only the key its
store supports, so neither store sees a declaration it does not understand.

## Chrome/Chromium Local Install

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click Load unpacked.
4. Select this `extension` folder.
5. Visit `https://claude.ai/settings/usage`.

## Firefox Temporary Install

1. Open `about:debugging#/runtime/this-firefox`.
2. Click Load Temporary Add-on.
3. Select `manifest.json` in this `extension` folder.
4. Visit `https://claude.ai/settings/usage`.

## Store Packaging

Never zip the parent project folder by hand. Run:

```bash
npm install          # once, installs jsdom for the tests
npm run pack:stores  # validates, then writes dist/*.zip
```

The script validates the manifest and every file it references (icon pixel
dimensions, required fields, permission allow-list, no host permissions,
https-only host-scoped content-script matches, no development files, no network
calls in shipped code, version agreement with the content script), writes one
zip per store, reads each zip back, and verifies every CRC.

Packaging is deterministic: entries are sorted, stored uncompressed, and stamped
with a fixed timestamp, so the same tree always produces byte-identical zips.

Output (gitignored):

```
dist/claude-usage-reticle-chrome-<version>.zip    # background.service_worker
dist/claude-usage-reticle-firefox-<version>.zip   # background.scripts + gecko id
dist/SHA256SUMS.txt
```

The script never uploads anything. Submitting to the Chrome Web Store or AMO
stays a human decision.

`extension/entitlements.js` is a design seam for a possible future Pro tier.
It is deliberately **not** referenced by `manifest.json`, so it is not packaged,
and it gates nothing. See `docs/ENTITLEMENTS.md`.

## Tests

```bash
npm test
```

- `test/dom-contract.test.mjs` runs the shipped content script against a saved
  DOM fixture per provider and asserts which bars get a reticle.
- `test/sync-drift.test.mjs` keeps the userscript, extension and bookmarklet
  selectors identical, and guards the Issue #8 meter/progressbar union.
- `test/pack-stores.test.mjs` checks the store packages and proves the validator
  rejects broken ones.
- `test/entitlements.test.mjs` proves the seam cannot gate anything by default.
