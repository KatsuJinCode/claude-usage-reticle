# Claude Usage Reticle

A pace tracker for AI coding-assistant usage limits. It overlays each provider's usage page with reticles that compare your actual usage against where you would be if you spread that limit evenly across the reset window.

As of v3.8 / v3.7.0 it works across multiple providers: **Claude**, **Codex** (ChatGPT), **Z.ai**, **MiniMax**, and **Google Gemini**. The repo name keeps "claude" for historical reasons.

![Claude usage tracker with reticles](demo_images/usage-tracker.png)

## What It Does

Adds two markers to each supported usage bar:

1. **Blue usage marker** - Shows where your current usage sits, converted to an equivalent time in the reset window
2. **Delta marker** - Shows how far OVER or UNDER the expected pace is

### Visual Indicators

- **Green overlay + label** = Under budget (you have capacity to spare)
- **Red glow + overlay + label** = Over budget (consider slowing down)
- **Color intensity** scales with how far off budget you are

### Example Reading

If your label shows `1d 5h OVER (15%)`, it means your usage is 15 percentage points ahead of the even-spend pace, equivalent to about 1 day and 5 hours of active window time.

### Supported pages

| Provider | URL | Notes |
|---|---|---|
| Claude | `claude.ai` → Settings → Usage | Reticles on Current session + Weekly bars. Settings panel for active-window (days + hours). |
| Codex | `chatgpt.com/codex/cloud/settings/analytics` | Reticles on 5h + Weekly usage limit cards (incl. GPT-5.3-Codex-Spark). |
| Z.ai | `z.ai/manage-apikey/coding-plan/personal/usage` | Reticles on Weekly + Monthly quotas. 5 Hours Quota row not reticled — Z.ai does not expose a reset timestamp for the rolling 5h window. The earlier `/manage-apikey/subscription` (click Usage tab) path is also still matched. |
| MiniMax / MiniMax M3 | `platform.minimax.io/console/usage` | Reticles on the 5h limit and the Video bonus daily counter. The Weekly limit currently displays as "∞ Unlimited" on Yearly Max plans — those rows are skipped (no over/under to plot) but the snapshot records `unlimited: true` so the local-usage-cache feature can tell them apart from rows where the fill width just failed to parse. The pre-M3 `/user-center/*` path is also matched for accounts still being migrated. The new "Plan Usage Details" panel (Usage Trend chart + Usage Heatmap + token counts) renders below the three usage rows and does not affect row detection. |
| Google Gemini | `gemini.google.com/usage` | Reticles on Current (Hourly) + Weekly bars. Visual cloning matches both cards perfectly. Local scraping toggle, custom refresh rates, and thresholds available. |

### Want another provider?

Open an issue at [github.com/KatsuJinCode/claude-usage-reticle/issues](https://github.com/KatsuJinCode/claude-usage-reticle/issues) with: a screenshot of the page showing the usage bar(s), the URL, and a snippet of the DOM around one bar (right-click → Inspect → copy outer HTML). If the bar layout is similar to one of the existing handlers, I can add support.

## Installation

### Option 1: Chrome Extension (Recommended)

For automatic running with no script manager required:

1. Download the project ZIP from [GitHub](https://github.com/KatsuJinCode/claude-usage-reticle/archive/refs/heads/main.zip), or clone the repo locally
2. Unzip it and keep the folder somewhere stable
3. Open `chrome://extensions`
4. Enable **Developer mode**
5. Click **Load unpacked**
6. Select the unzipped `extension` folder
7. Visit [claude.ai/settings/usage](https://claude.ai/settings/usage)

The extension popup controls on/off state and custom budget-window settings.

### Option 2: Bookmarklet (No Install)

1. Visit the **[installation page](https://katsujincode.github.io/claude-usage-reticle/bookmarklet.html)**
2. **Chrome/Edge**: Drag the button to your bookmarks bar
   **Firefox**: Click Copy, create a new bookmark, paste as URL
3. Go to [claude.ai/settings/usage](https://claude.ai/settings/usage)
4. Click the bookmark

### Option 3: Tampermonkey (Auto-runs)

For automatic running every time you visit the page:

1. Install [Tampermonkey](https://www.tampermonkey.net/) browser extension
2. **Enable script injection** (required for Chrome/Edge):
   - **Chrome/Edge v138+**: Right-click Tampermonkey icon > "Manage Extension" > Enable "Allow User Scripts"
   - **Older Chrome/Edge**: Go to `chrome://extensions` > Enable "Developer Mode" (top-right toggle)
3. Try one of these install methods:
   - **[Install from Greasy Fork](https://greasyfork.org/en/scripts/559145-claude-usage-reticle)**
   - **[Install from Raw File](https://github.com/KatsuJinCode/claude-usage-reticle/raw/main/usage-reticle.user.js)**

## How It Works

### Position Calculation

The "NOW" position (where you *should* be) is calculated as:

```
Current Session: (5 - hours_until_reset) / 5 * 100%
Weekly Limits:   (168 - hours_until_reset) / 168 * 100%
```

### Color Scaling

The delta label color uses dynamic scaling:
- **Floor**: 35% minimum intensity (even small differences are visible)
- **Speed**: 2x scaling (reaches full intensity at 50% difference)
- **Formula**: `intensity = 0.35 + 0.65 * min(abs(diff) / 100 * 2, 1)`

## Features

| Feature | Description |
|---------|-------------|
| Time delta | Shows difference as "1d 5h OVER" or "2h 30m UNDER" |
| Percentage | Displays exact percentage difference in parentheses |
| Usage time | Blue marker shows equivalent day/time for your usage |
| Color scaling | Dynamic intensity based on how far off budget |
| Red glow | Over-budget state shows glow effect around overlay |
| Green fill | Under-budget state shows solid green overlay |
| Custom windows | Weekly bars can compress expected pace into active days/hours (Extension only) |
| Event-driven refresh | Updates on page changes, focus, and visibility changes |
| Soft shadows | Text has soft drop shadow for readability |
| Google Gemini Support | Full support for tracking Google Gemini usage limits on `gemini.google.com/usage` — no public API exists, so data is scraped directly from the page |
| Hourly & Weekly Progression | Real-time pacing reticles on both the Hourly/Session (5h rolling) limit and the Weekly limit bars (Gemini) |
| Cloned Weekly Limit Card | Gemini does not render a native weekly progress bar, so the script deep-clones the hourly card DOM (classes, styles, text elements) to construct a visually identical Weekly limit card alongside it |
| Local Scraping & Logging | Opt-in toggle (Gemini-only) that, on each page refresh, writes the latest scraped usage snapshot to `localStorage` (key: `geminiUsageScrapedData`) on `gemini.google.com` and, when using the extension, to `chrome.storage.local`. There is no automatic file export — see Limitations. |
| Customizable Refresh Slider | Range slider (5–120 minutes, Gemini-only) to control how often the page auto-reloads to capture fresh usage numbers, since Gemini has no reactive data push |
| Dynamic Layout Spacing | On Claude, usage bars are unobstructed — nothing sits directly above or below the progress track. On the other four providers (Gemini, Codex, Z.ai, MiniMax) the bars are sandwiched vertically by text you need to read: a title/label above and a reset timestamp below. Without extra clearance the 22px reticle labels collide with that text. The script automatically injects `margin-top: 26px !important` and `margin-bottom: 26px !important` on non-Claude progress tracks to push sibling text clear of the labels. |

## Limitations

- The script relies on each provider's current page structure. If a provider updates their UI, the relevant handler may need updating.
- The bookmarklet runs once per click. Navigate away and back? Click it again.
- **Gemini Local Scraping — storage only, no file export**: When local scraping is enabled the snapshot is written to `localStorage` on `gemini.google.com` (key: `geminiUsageScrapedData`) and to `chrome.storage.local` (extension only). There is no built-in file download or configurable output path. To read the data: open DevTools on the Gemini usage page → Console → `JSON.parse(localStorage.getItem('geminiUsageScrapedData'))`. A proper export/file-output feature is not yet implemented.

**Last tested:** May 2026

## Files

| File | Purpose |
|------|---------|
| `bookmarklet.html` | Installation page with drag-to-install button and clean embedded bookmarklet injector |
| `usage-reticle.user.js` | Tampermonkey userscript and extension content script source |
| `extension/` | Manifest V3 browser extension package |
| `test-time-parsing.html` | Unit tests for time calculation |
| `color-calibrator.html` | Development tool for tuning color scaling |

## Releasing a new version

The userscript and the browser extension are **two separate products** with their own version numbers. They share most of the same JS, but a change that only affects one side does not require bumping the other.

**Userscript release** (`usage-reticle.user.js`)
1. Bump `// @version` in the file header — Tampermonkey checks this to detect updates. **Don't skip this**: if you only bump the internal constants, installed copies will silently stay on the old version.
2. Bump `SCRIPT_VERSION` and `BUILD_ID` constants in the IIFE body so the in-page debug label matches.

**Extension release** (`extension/`)
1. Bump `"version"` in `extension/manifest.json` — Chrome / Firefox use this to detect updates.
2. If the shared JS body changed, mirror the changes into `extension/content/usage-reticle.content.js` and bump its `SCRIPT_VERSION` / `BUILD_ID` to the extension's new version.

When the change is in shared code that affects both sides, do both releases in the same commit. The two version numbers are independent and do not need to match.

## Version History

### Userscript v3.15 / Extension v3.15.0 (Current)
- **Z.ai: fixed Weekly Quota losing its reticle once usage crossed Z.ai's own warning threshold.** Z.ai switches a row's fill from a blue `bg-gradient-*` class to a plain inline `background-color` (observed: orange, `rgb(255,142,66)`) once that row's usage gets high enough — exactly the row you'd most want a reticle on. The fill-bar selector required the `bg-gradient` class; broadened it to match the `h-full rounded-sm` prefix both fill variants share.
- **Z.ai: the "Monthly" quota row was renamed "MCP Quota".** Its title no longer matched the pattern used to classify it as a ~30-day window, so it silently fell back to the weekly (168h) bucket. Added `MCP Quota` alongside `Monthly` to the same 720h bucket (same slot, same reset cadence).

### Userscript v3.14 / Extension v3.14.0
- **Claude: usage moved from a settings sub-panel to its own full page** (`claude.ai/new#settings/usage`), breaking reticle placement entirely. Two fixes:
  - The weekly row's title changed from "All models" (and the other per-model labels) to **"This week"** — added to `WEEKLY_ROWS`.
  - The redesign dropped the `<section>` headings ("Plan Usage Limits" / "Weekly Limits") the script gated bars on; `sectionAllowsBar()` now treats an unheaded section as unrestricted (still correctly rejects the new "This week's usage by product" per-product breakdown bars, whose section does have a heading, just not a recognized one).
  - Verified against the live, logged-in page via direct DOM inspection (`agent-browser`): both bars now resolve correctly; the four decoy per-product bars (Claude Code / Chats / Cowork / Other) are still excluded.

### Userscript v3.12 / Extension v3.12.0
- **Z.ai: documented the new direct usage URL** `https://z.ai/manage-apikey/coding-plan/personal/usage`. The previous workflow (visit `/manage-apikey/subscription` and click the Usage tab) is no longer required. The existing `z.ai/manage-apikey/*` `@match` and DOM detection (`subscription_usage-limit-card__M8soo`) already cover the new path, so no code change was needed — just a README update.
- **MiniMax: explicit "Unlimited" handling for the Weekly limit row.** Yearly Max plans render the Weekly row as "∞ Unlimited" (no `style.width` fill, plus a "∞" character next to the label). The handler now detects this via `unlimited` regex in the info column and `∞` in the label column, records `unlimited: true` in the local-usage-cache snapshot, and skips the reticle as before. `unlimited: true` disambiguates the row from one where the fill width just failed to parse (both produce `percentUsed: null` otherwise). No other platform in the script has an "unlimited" value, so the check is MiniMax-specific.
- **MiniMax: verified the new "Plan Usage Details" panel** (Usage Trend chart + Usage Heatmap + token counts) below the three usage rows does not affect row detection. The row selector `div.grid.grid-cols-[120px_minmax(0,1fr)_auto]` still matches only the three usage rows; the new visualizations use different grid classes.

### Userscript v3.10 / Extension v3.10.0
- **Fixed Claude current-position regression**: `findResetBlock()` had its DOM traversal order changed in v3.9 — `node = node.parentElement` was moved from the top of the loop to the bottom, causing the first iteration to search the bar's immediate parent instead of its grandparent. This matched wrong elements (bar internals instead of the actual reset text), producing stale `nowPos` values that froze the "current time" reticle in place. Reverted to top-of-loop traversal.
- **Fixed Codex overlay color invisible against native bar**: Codex's native progress bars are green for under-budget rows. The reticle's green under-budget overlay was the same hue, making the overlay appear to stretch from 0% to the now-marker instead of between the two reticles. Changed Codex (and all `fillDirection: 'remaining'` platforms) to use **blue** for under-budget instead of green (hue 217 vs 142), matching the reticle label color via `getColorCodexUnder()`. Over-budget stays red.
- **Fixed MiniMax "MCP Understand Image" bucketing**: MiniMax renamed "Image Understanding" to "MCP Understand Image". The 5-hour bucket regex (`/Image\s+Understanding/`) no longer matched, causing it to fall into the 24-hour bucket with wrong reset calculations. Added `MCP\s+Understand` to the 5h bucket regex. Also covers "MCP Web Search" (already matched by `Web\s+Search` but now explicit).

### Userscript v3.8 / Extension v3.7.0
- Added full support for **Google Gemini** at `gemini.google.com/usage`. Google does not expose a public API for usage data, so all data is scraped directly from the DOM.
- Injected real-time pacing reticles on both the **Hourly/Session (5h rolling)** and **Weekly** limit bars on the Gemini usage page.
- Reconstructed the Gemini **Weekly limit card** by deep-cloning the hourly card's DOM structure (all classes, text sub-elements, and styles) since Gemini does not render a native weekly progress bar. This guarantees absolute layout and typography parity between the two cards.
- Implemented **Local Scraping & Logging** (Gemini-only, opt-in toggle): on each page refresh, saves the current hourly and weekly usage percentages and reset times to `localStorage` on `gemini.google.com` and to `chrome.storage.local` (extension). No file export exists yet — data is read via DevTools console.
- Added a **Refresh Interval slider** (5–120 minutes, Gemini-only) and an **Over-Budget Color Threshold slider** so users can tune how aggressively the reticles change color.
- Cleaned up reset-timestamp parsing to strip concatenated percentage text that appeared alongside the reset time string.
- Fixed **Cross-Provider Reticle Label Collisions**: Claude's usage bars are unobstructed — nothing sits directly above or below the progress track. The other four supported providers (Gemini, Codex, Z.ai, MiniMax) sandwich their bars vertically between a title/label above and a reset timestamp below. Without extra clearance, the 22px-tall reticle labels collide with that surrounding text. The fix passes `platform.id` through to `renderGenericBar` and injects `margin-top: 26px !important` and `margin-bottom: 26px !important` on the progress track for every platform except Claude, pushing sibling text clear of the labels on all four affected providers.
- Verified parity of all Gemini and spacing changes between the Tampermonkey userscript and the Chrome Extension content script.

### Userscript v3.4 / Extension v3.3.0
- Fixed a latent init-order bug that had been there since v3.0. The boot section called `init()` at the top of the IIFE, but the `platforms` object literal isn't assigned until 150 lines further down. Because `var` declarations hoist names without values, the first `currentPlatform()` lookup saw `platforms === undefined`, silently returned null, `isUsagePage()` returned false, and the script bailed without drawing anything. Sometimes a later DOM mutation would re-trigger the render and "heal" it; sometimes the page sat empty. Moved the `init()` call to the bottom of the IIFE so every declaration has run before init touches them
- Extended the auto-reload to Z.ai as well — Z.ai also requires manual refresh to update usage. Auto-reload is now active on MiniMax, Codex, and Z.ai. Only Claude is excluded (its bars update reactively)

### Userscript v3.3 / Extension v3.2.0
- Extended the focus / 10-minute auto-reload to the Codex analytics page. Codex's view only re-fetches usage on navigation, so without this it shows the snapshot from when you first opened the tab

### Userscript v3.2 / Extension v3.1.0
- MiniMax: usage percent is now read from the fill bar's own `style.width` instead of regex-matching the row text. The displayed "N / M" denominator runs straight into the "P% Used" span with no whitespace ("33 / 10033% Used"), and the old regex grabbed `10033`, clamping every row to 100% and producing nonsense "OVER" overlays
- MiniMax: page now auto-reloads when the tab regains focus (debounced — ignored within 60s of last load) and again every ~10 minutes while focused. MiniMax requires manual refresh to get fresh usage numbers; other platforms update reactively and are unaffected

### Userscript v3.1
- Tampermonkey `@version` header was missed in the v3.0 release, so installed copies were never offered the update — bumped to 3.1 so update detection works again
- No code changes; extension was unaffected and stayed at 3.0.0

### v3.0
- Multi-platform: Codex, Z.ai, MiniMax handlers added alongside Claude
- Platform router selects the right handler by hostname; each handler knows its own DOM hooks and reset-text format
- Generic renderer respects fillDirection (e.g. Codex's bars represent "% remaining" not "% used")
- Forces `overflow: visible !important` on the bar so providers using utility-CSS `overflow-hidden` don't clip the reticle children
- Userscript `@match` and extension `content_scripts.matches` narrowed per-platform: `claude.ai/*`, `chatgpt.com/codex/*`, `z.ai/manage-apikey/*`, `platform.minimax.io/user-center/*`
- Active-window settings panel + day-boundary markers remain Claude-only for v3.0; other platforms render the basic three reticles only

### v2.6
- Handles Anthropic's settings-as-hash-routed-modal redesign (`/new#settings/usage`)
- Userscript `@match` and extension content-script matches broadened to `claude.ai/*`
- `isUsagePage()` accepts both legacy path and hash forms
- Added `hashchange` listener so reticles attach/detach with in-app settings tabs
- Per-bar signature cache now requires at least one reticle child to count as a hit, so React's reconciliation of weekly bars no longer leaves bars un-reticled

### v2.5
- Added a dedicated Manifest V3 browser extension package
- Extension popup controls enable/disable and custom budget-window settings
- Fixed Current session filtering for Claude's redesigned Usage page
- Switched tracker injection to Claude's live `aria-label="Usage"` progressbars
- Uses nearest `Resets...` block detection for reliable rendering

### v2.0
- Usage time reticle showing equivalent day/time
- Delta reticle with time difference and percentage
- Dynamic color scaling with 35% floor and 2x speed
- Green overlay for under budget, red glow for over budget
- Soft shadow text styling for contrast
- Firefox compatibility with copy-to-clipboard fallback (bookmarklet)
- SPA navigation support (Tampermonkey)

### v1.5 (Legacy)
- Single NOW reticle showing current time position
- Basic red marker with triangular arrows

## Contributors

- [KatsuJinCode](https://github.com/KatsuJinCode) - Original Author
- [NemesisHubris](https://github.com/NemesisHubris)
- [podfishapp](https://github.com/podfishapp)

## Development

```bash
npm install          # once; installs jsdom, the only dev dependency
npm test             # DOM contract, drift, packaging and entitlements tests
npm run pack:stores  # validate both store packages and write dist/*.zip
```

- **Per-provider DOM contract tests.** `test/fixtures/` holds a saved DOM
  snapshot for each supported provider. The tests run the real shipped content
  script against each one and assert which bars receive a reticle, so a provider
  redesign fails the suite instead of reaching users. Both Claude layouts are
  covered, including the Issue #8 `role="meter"` redesign and the older
  `role="progressbar"` shape.
- **Drift tests.** The userscript, extension and bookmarklet must keep identical
  bar selectors; `npm test` fails if they diverge or if the meter/progressbar
  union is dropped from any of the three.
- **Store packaging.** `npm run pack:stores` validates the manifest and packaged
  files for the Chrome Web Store and Firefox AMO, then writes a deterministic zip
  per store into `dist/` (gitignored). It never uploads anything.

See `extension/README.md` for the packaging details and `docs/ENTITLEMENTS.md`
for the (inert, unpackaged) Pro-tier seam.

## License

MIT - Use it, share it, modify it.

---

*Made for the Claude community. Not affiliated with Anthropic.*
