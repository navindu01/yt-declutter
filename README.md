# YT Declutter

A lightweight Manifest V3 browser extension to declutter and minimalize YouTube's **top bar**, **sidebar**, and **chrome** — with an `x-minimal`-inspired floating search modal, optional word rail, and monochrome settings popup.

## Keyboard Shortcuts

- `/` — Open the floating search modal when **Search in Sidebar** or **Word Rail** is enabled (outside text inputs).
- `⌘K` / `Ctrl+K` — Open the floating search modal anywhere on YouTube (live YouTube autocomplete suggestions, jump to subscribed channels with `@`, `Tab` to fill a suggestion, re-run recent searches, or jump to pages).
- `Alt+Shift+R` (`⌥⇧R`) — Instantly toggle YT Declutter on or off (with a bottom toast and `undo` action).
- `Alt+Shift+G` (`⌥⇧G`) — Toggle **Ghost Mode** on or off.
- `Alt+Shift+C` (`⌥⇧C`) — Toggle **Class Mode** on or off (blocked while locked on an unfinished video).

## Features

### Look
- **Minimal Palette** — warm monochrome surfaces (`#0d0d0d` dark / `#ffffff` light), subtle hairlines, and thin scrollbars.
- **Font** — YouTube default, system `sans`, or system `mono`.
- **Labels** — optionally lowercase interface chrome labels while keeping video titles and subscribed channel names untouched.

### Top Bar
- **Hide Top Bar** — removes the entire top header (`ytd-masthead`) and reclaims the full top margin (pairs cleanly with **Search in Sidebar**).
- **Search in Sidebar** — hides the top bar search area and adds a native-styled **Search** item to the sidebar (matching icons, borders, centering, compact spacing, font, lowercase, and active highlight) that opens the floating `x-minimal`-style search modal.
- **Minimal Search Bar** — flat, borderless search input without bulky search button chrome (centered idle placeholder; press Enter to search).
- **Compact Top Bar** — slimmer `42px` borderless header aligned cleanly with the sidebar.
- **Hide Voice Search**, **Hide Create Button**, **Hide Notifications**, **Hide Country Code**, **Hide YouTube Logo**, **Hide Profile Avatar**, and **Hide Category Chips**.

### Sidebar
- **Sidebar Mode** — choose between:
  - `youtube` — YouTube's sidebar with granular declutter & style toggles.
  - `word rail` — replaces YouTube's Polymer drawer with a floating text-only navigation rail (`home`, `subscriptions`, `history`, `playlists`, `watch later`, `liked`, `you`, plus `search /`).
  - `hidden` — removes the sidebar completely and reclaims full page width.
- **Active Page Highlight** — choose `dot` (default: no pill + dimmed inactive items + bright bold active label with a crisp dot), `bar` (thin left highlight bar), `bright` (bright bold text only), or `pill` (stock YouTube).
- **Minimal Styling** — Hide Sidebar Icons (text-only), Hide Sidebar Borders, Center Sidebar Text, Compact Sidebar, and Hide Mini Rail.
- **Section Declutter** — Hide Shorts, Explore, "More from YouTube", Footer & Utility links, Subscriptions list, and "You" section.

### Watch (Video) Page
- **Focus Mode** — centers the video in a quiet single column, hiding recommendations, comments, live chat, and end cards.
- **Minimal Actions & Description** — strips bulky pill backgrounds off Like/Share/Save buttons, hides noisy Clip/Thanks/Download/Ask/Join clutter, and turns the description box into a clean hairline section.
- **Granular Toggles** — Hide Recommendations (auto-centering the video), Hide Comments, Hide Description, Hide Action Buttons, Hide End Cards, Hide Live Chat, Hide Counts (views, likes, subscribers, comments), and Hide Merch & Promos (default: on).

### Channel Page
- **Channel Banner** — `full`, `slim` (110px cropped strip), or `off` (inspired by `x-minimal` profile banners).
- **Minimal Channel Header** — calmer `88px` avatar, tighter vertical spacing, hairline tab divider, flat tonal buttons, and hides the Join button.
- **Open on Videos Tab** — lands directly on a channel's Videos grid when opening `/@handle` (clicking the Home tab still works).
- **Hide Channel Trailer** — hides and pauses auto-playing featured channel trailers so there is no background audio.
- **Hide Channel Shorts**, **Hide Extra Tabs** (Store, Posts, Podcasts, Releases, Courses, Membership, Channels & merch shelves), and **Hide Channel Counts** (subscriber & video counts while keeping `@handle`).

### Ghost Mode (adapted from `morphytpatch`)
- **Network-level watch & search history blocking** — blocks `/api/stats/playback`, `/api/stats/watchtime`, `/api/stats/delayplay`, `/api/stats/qoe`, `/api/stats/atr`, `/ptracking`, and `/youtubei/v1/log_event` across `*.youtube.com` (including `s.youtube.com`), and strips account credentials from `/youtubei/v1/search` & Shorts watch requests via MV3 `declarativeNetRequest` while keeping you signed in.
- **Player button & 3-dot video menu** — quick Ghost toggle in the player control bar (right-click for history/timer/channels) and **"Play in Ghost mode"** in any video's 3-dot menu for per-video protection.
- **Timed sessions (`15m / 30m / 60m`)**, **Auto-Ghost Shorts**, **Auto-Ghost from Search**, and **Auto-Ghost Channels** (save channels whose videos always open privately).
- **On-device Ghost History** — stores private resume positions strictly locally; click the `ghost` corner badge or right-click the player Ghost button to search, resume, remove, or clear entries.

### Class Mode (adapted from `morphytpatch`)
- **Global, Single-Video & Playlist Completion Lock** — lock playback via the popup, `Alt+Shift+C`, the in-player graduation-cap button, or **"Play in Class mode"** in any video's 3-dot menu until the video completes (`>= 98%` or within `3s` of end, ignoring pre-roll/mid-roll ads, or stream ended; auto-unlocks on error). Syncs lock state across all open YouTube tabs and shows a completion prompt (`next in playlist`, `keep class mode`, `exit class mode`).
- **Anti-Bypass & Interactive Class Panel** — clicking the corner badge (`class · 42% · 2 skips`) opens the Class status panel with progress bar, skip reset countdown, Pomodoro study timer (`25m / 45m / 60m`), and a deliberate **hold-3s emergency unlock** (also enforced in the popup so you can't casually bypass a lock in 1 click).
- **Fullscreen Focus Lock** — locks playback into a full-viewport study view until the video finishes, blocking navigation away.
- **Rolling Forward-Skip Quota & Scrub-Ahead Lock** — blocks large seekbar scrubs (`> 65s`) and number-key (`0–9`) scrubbing, and enforces a rolling forward-skip quota (`0 / 2 / 3 / 5 / 10` per `5m / 10m / 15m / 30m` window) while keeping rewinding free.
- **Speed Cap & Hold-2x Block** — caps playback speed (`1x / 1.25x / 1.5x`), blocks `Shift+>` speed-up past the cap, and blocks press-and-hold mouse/Spacebar 2x fast-forward.
- **Study Helpers** — Hide Distractions (blocks Shorts routes, hides recommendations, comments, end cards, disables autoplay), Auto-Mute on start, and Auto-Enable Captions.

All settings sync via `chrome.storage.sync`, mirror to `localStorage` for flicker-free first paint at `document_start`, and apply **live** without reloading.

## Install

### Option 1: Download from Releases (Recommended)
Grab the latest zip from the **[GitHub Releases](https://github.com/navindu01/yt-declutter/releases)** page:

- **Chrome / Brave / Edge / Arc / Chromium** (`yt-declutter-chrome-v*.zip`):
  1. Unzip the downloaded archive.
  2. Open `chrome://extensions` and enable **Developer mode** (top-right toggle).
  3. Click **Load unpacked** and select the unzipped folder.
- **Firefox** (`yt-declutter-firefox-v*.zip`):
  - For temporary testing: open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick the `.zip` (or its `manifest.json`).
  - The Firefox zip is also ready for direct upload to **addons.mozilla.org (AMO)**.

### Option 2: Build Packages from Source

```bash
node scripts/package.mjs
```

This builds both `dist/yt-declutter-chrome-v*.zip` and `dist/yt-declutter-firefox-v*.zip` with zero external dependencies.

See **[PRIVACY.md](PRIVACY.md)** for full details on permissions and local-only storage.

## Project Structure

- `manifest.json` — Manifest V3 extension configuration
- `src/background/background.js` — Service worker for YouTube autocomplete suggestions and Ghost Mode `declarativeNetRequest` watch-history blocking
- `src/shared/settings.js` — Single source of truth for defaults, choices, v1→v2 migration, and tune schema
- `src/shared/modes.js` — `ClassModeEngine` state machine and Ghost Mode on-device history helpers
- `src/content/classifier.js` — DOM classifiers for dynamic YouTube top bar, sidebar, watch page, and channel elements
- `src/content/ui.js` — Isolated Shadow DOM search modal, word rail, mode status badges, Ghost History modal, and toast
- `src/content/content.js` — Applies settings at `document_start`, handles SPA navigation, shortcuts, Class Mode, Ghost Mode, and observers
- `src/content/declutter.css` — Palette tokens and attribute-driven CSS rules
- `src/popup/` — Monochrome hairline popup UI driven by `TUNE_SCHEMA`
- `tests/classifier.test.mjs` — Unit tests for settings, migrations, DOM classifiers, suggestions parser, Class Mode, and Ghost Mode

## Running Tests

```bash
node --test tests/classifier.test.mjs
```

## License & Credits

Licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE) and [NOTICE](NOTICE).

- Minimal palette, typography conventions, word rail, and search modal design adapted from **X–Minimal** (Copyright © 2026 Cody Collier, GPL-3.0).
- **Class Mode** (`ClassModeEngine`) and **Ghost Mode** features adapted from **Morphe Patches** (Copyright © 2026 Morphe, GPL-3.0, [MorpheApp/morphe-patches](https://github.com/MorpheApp/morphe-patches)).

YT Declutter is an independent project and is not affiliated with YouTube, Google LLC, Morphe, or X–Minimal.
