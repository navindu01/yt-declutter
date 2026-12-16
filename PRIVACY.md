# Privacy Policy — YT Declutter

**Effective date:** 2026-12-16

YT Declutter is designed to declutter YouTube locally in your browser without collecting or sharing your personal data.

## Data We Do Not Collect
- YT Declutter does **not** run any analytics, telemetry, crash reporting, or tracking servers.
- YT Declutter does **not** collect, sell, or transmit your browsing history, Google account information, or settings to any third party.

## Data Stored Locally in Your Browser
- **Extension settings** (`chrome.storage.sync` and `localStorage` on `youtube.com`): stores only your UI/feature toggle preferences so they apply immediately on page load and sync across your own signed-in browser profiles.
- **Ghost Mode private history, auto-ghost channels, and timer** (`chrome.storage.local`): stored strictly on your device and never uploaded anywhere. You can remove individual items or clear everything at any time from the Ghost Mode panel.
- **Class Mode lock/skip state & recent search terms** (`localStorage` on `youtube.com`): stored strictly in your browser to persist active focus locks across tab reloads and speed up local search history.

## Network Requests Made by the Extension
YT Declutter makes only one type of network request on its own:
- **YouTube search suggestions** (`https://suggestqueries-clients6.youtube.com/complete/search`): when you type into YT Declutter's floating search modal, the extension queries YouTube's public autocomplete endpoint without credentials (`credentials: "omit"`) to display search and channel suggestions.

## Permissions Used
- **`storage`**: saves your settings and optional on-device Ghost Mode history/channels.
- **`declarativeNetRequest`**: used exclusively when **Ghost Mode** is enabled to block YouTube watch-history/telemetry pings (`/api/stats/*`, `/ptracking`, `/youtubei/v1/log_event`) and strip account credentials from YouTube search requests so they are not recorded to your account history.
- **`alarms`**: expires timed Ghost Mode sessions (`15m`, `30m`, `60m`) accurately in the background.
- **Host permissions (`https://*.youtube.com/*`, `https://suggestqueries-clients6.youtube.com/*`)**: required to apply declutter styles/scripts on YouTube, fetch autocomplete suggestions, and apply Ghost Mode network rules across YouTube subdomains (including `s.youtube.com`).

## Contact
If you have privacy questions or issues, please open an issue at:
https://github.com/navindu01/yt-declutter/issues
