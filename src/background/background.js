(function initBackground() {
  "use strict";

  const SUGGEST_ENDPOINT =
    "https://suggestqueries-clients6.youtube.com/complete/search?client=youtube&ds=yt&q=";
  const STORAGE_KEY = "ytDeclutterSettings";
  const GHOST_TIMER_KEY = "ytDeclutterGhostUntilMs";
  const CLASS_TIMER_KEY = "ytDeclutterClassUntilMs";
  const MAX_CACHE = 80;
  const cache = new Map();

  // DNR dynamic rule ID ranges:
  // 1001..1019 -> global Ghost Mode session rules (stats blocking + search/auth anonymization)
  // 2001..2019 -> per-tab Ghost Mode rules (per-video / auto-Shorts / auto-Search / auto-Channel)
  // NOTE: YouTube Web sends watch-history pings to BOTH www.youtube.com AND s.youtube.com!
  const GHOST_BLOCK_PATTERNS = [
    "||youtube.com/api/stats/playback*",
    "||youtube.com/api/stats/watchtime*",
    "||youtube.com/api/stats/delayplay*",
    "||youtube.com/api/stats/qoe*",
    "||youtube.com/api/stats/atr*",
    "||youtube.com/ptracking*",
    "||youtube.com/youtubei/v1/log_event*",
  ];

  // Strip account credentials on search & reel_item_watch requests in Ghost Mode so
  // searches and Shorts do not pollute YouTube search/watch history while staying signed in.
  const GHOST_ANONYMIZE_PATTERNS = [
    "||youtube.com/youtubei/v1/search*",
    "||youtube.com/youtubei/v1/reel/reel_item_watch*",
  ];

  const ANON_REMOVE_HEADERS = [
    "cookie",
    "authorization",
    "x-goog-authuser",
    "x-goog-pageid",
    "x-goog-visitor-id",
  ];

  const GLOBAL_RULE_BASE = 1001;
  const TAB_RULE_BASE = 2001;
  const GHOST_ALARM_NAME = "ytd-ghost-timer-expire";
  const CLASS_ALARM_NAME = "ytd-class-timer-expire";

  const ghostTabIds = new Set();

  function buildGhostRules(baseId, tabIds, anonymizeSearch = true) {
    const resourceTypes = ["xmlhttprequest", "ping", "image", "other", "script", "media", "sub_frame"];
    const rules = GHOST_BLOCK_PATTERNS.map((urlFilter, idx) => {
      const condition = { urlFilter, resourceTypes };
      if (Array.isArray(tabIds) && tabIds.length > 0) {
        condition.tabIds = tabIds;
      }
      return {
        id: baseId + idx,
        priority: 1,
        action: { type: "block" },
        condition,
      };
    });

    // Only anonymize search in session-wide Ghost Mode (or when explicitly requested)
    if (anonymizeSearch) {
      GHOST_ANONYMIZE_PATTERNS.forEach((urlFilter, idx) => {
        const condition = {
          urlFilter,
          resourceTypes: ["xmlhttprequest", "other"],
        };
        if (Array.isArray(tabIds) && tabIds.length > 0) {
          condition.tabIds = tabIds;
        }
        rules.push({
          id: baseId + GHOST_BLOCK_PATTERNS.length + idx,
          priority: 2,
          action: {
            type: "modifyHeaders",
            requestHeaders: ANON_REMOVE_HEADERS.map((header) => ({
              header,
              operation: "remove",
            })),
          },
          condition,
        });
      });
    }

    return rules;
  }

  function allRuleIds(baseId) {
    const total = GHOST_BLOCK_PATTERNS.length + GHOST_ANONYMIZE_PATTERNS.length;
    return Array.from({ length: total }, (_, idx) => baseId + idx);
  }

  async function applyGlobalGhostRules(active) {
    if (typeof chrome === "undefined" || !chrome.declarativeNetRequest) return;
    try {
      const globalIds = allRuleIds(GLOBAL_RULE_BASE);
      if (chrome.declarativeNetRequest.getDynamicRules) {
        const existing = await chrome.declarativeNetRequest.getDynamicRules();
        const existingGlobalCount = existing.filter(
          (r) => r.id >= GLOBAL_RULE_BASE && r.id < GLOBAL_RULE_BASE + globalIds.length
        ).length;
        if (active && existingGlobalCount === globalIds.length) return;
        if (!active && existingGlobalCount === 0) return;
      }
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: globalIds,
        addRules: active ? buildGhostRules(GLOBAL_RULE_BASE, null, true) : [],
      });
    } catch {
      // Ignore if DNR is unavailable in test environment
    }
  }

  async function applyTabGhostRules() {
    if (typeof chrome === "undefined" || !chrome.declarativeNetRequest) return;
    const ids = Array.from(ghostTabIds);
    try {
      await chrome.declarativeNetRequest.updateDynamicRules({
        removeRuleIds: allRuleIds(TAB_RULE_BASE),
        addRules: ids.length > 0 ? buildGhostRules(TAB_RULE_BASE, ids, false) : [],
      });
    } catch {
      // Ignore if DNR is unavailable
    }
  }

  async function readStoredSettings() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.sync) {
      return { enabled: true, ghostMode: false, ghostTimer: "off" };
    }
    return new Promise((resolve) => {
      chrome.storage.sync.get(STORAGE_KEY, (res) => {
        resolve((res && res[STORAGE_KEY]) || {});
      });
    });
  }

  async function readGhostUntilMs() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return 0;
    return new Promise((resolve) => {
      chrome.storage.local.get(GHOST_TIMER_KEY, (res) => {
        const val = Number(res && res[GHOST_TIMER_KEY]);
        resolve(Number.isFinite(val) && val > 0 ? val : 0);
      });
    });
  }

  async function writeGhostUntilMs(untilMs) {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    await new Promise((resolve) => {
      chrome.storage.local.set({ [GHOST_TIMER_KEY]: Math.max(0, untilMs) }, resolve);
    });
    if (chrome.alarms) {
      if (untilMs > Date.now()) {
        chrome.alarms.create(GHOST_ALARM_NAME, { when: untilMs });
      } else {
        chrome.alarms.clear(GHOST_ALARM_NAME);
      }
    }
  }

  async function writeClassUntilMs(untilMs) {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    await new Promise((resolve) => {
      chrome.storage.local.set({ [CLASS_TIMER_KEY]: Math.max(0, untilMs) }, resolve);
    });
    if (chrome.alarms) {
      if (untilMs > Date.now()) {
        chrome.alarms.create(CLASS_ALARM_NAME, { when: untilMs });
      } else {
        chrome.alarms.clear(CLASS_ALARM_NAME);
      }
    }
  }

  async function expireClassTimerIfNeeded() {
    if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    const untilMs = await new Promise((resolve) => {
      chrome.storage.local.get(CLASS_TIMER_KEY, (res) => {
        const val = Number(res && res[CLASS_TIMER_KEY]);
        resolve(Number.isFinite(val) && val > 0 ? val : 0);
      });
    });
    if (untilMs > 0 && Date.now() >= untilMs) {
      await writeClassUntilMs(0);
      const raw = await readStoredSettings();
      if (raw.classMode && chrome.storage.sync) {
        chrome.storage.sync.set({ [STORAGE_KEY]: { ...raw, classMode: false } });
      }
    }
  }

  async function syncGhostDnrState(settingsOverride) {
    const raw = settingsOverride || (await readStoredSettings());
    const enabled = raw.enabled !== false;
    let ghostOn = Boolean(enabled && raw.ghostMode);
    let untilMs = await readGhostUntilMs();

    if (ghostOn && untilMs > 0 && Date.now() >= untilMs) {
      // Timer expired — turn Ghost Mode back off
      ghostOn = false;
      untilMs = 0;
      await writeGhostUntilMs(0);
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.sync) {
        const updated = { ...raw, ghostMode: false };
        chrome.storage.sync.set({ [STORAGE_KEY]: updated });
      }
    }

    await applyGlobalGhostRules(ghostOn);
    return { active: ghostOn, untilMs: ghostOn ? untilMs : 0 };
  }

  // ---------- YouTube Autocomplete Suggestions ----------

  function parseSuggestionsPayload(text) {
    if (!text || typeof text !== "string") return [];
    const trimmed = text.trim();
    const start = trimmed.indexOf("[");
    const end = trimmed.lastIndexOf("]");
    if (start === -1 || end === -1 || end <= start) return [];

    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      if (!Array.isArray(parsed) || !Array.isArray(parsed[1])) return [];

      const results = [];
      const seen = new Set();
      for (const item of parsed[1]) {
        const raw = Array.isArray(item) ? item[0] : item;
        if (typeof raw !== "string") continue;
        const clean = raw.trim();
        if (!clean) continue;

        const meta = Array.isArray(item) && item[3] && typeof item[3] === "object" ? item[3] : null;
        const entry = { text: clean };

        if (meta) {
          const title = typeof meta.zao === "string" ? meta.zao.trim() : "";
          const subtitle = typeof meta.zaf === "string" ? meta.zaf.trim() : "";
          const avatar = typeof meta.zai === "string" ? meta.zai.trim() : "";
          const channelId = typeof meta.zav === "string" ? meta.zav.trim() : "";
          const isHandle = subtitle.startsWith("@");

          if (channelId || isHandle) {
            const href = isHandle ? `/${subtitle}` : `/channel/${channelId}`;
            entry.channel = {
              name: title || clean,
              handle: subtitle,
              channelId,
              href,
              avatar,
            };
          } else if (title && (subtitle || avatar)) {
            entry.entity = {
              title,
              subtitle,
              thumbnail: avatar,
            };
          }
        }

        const dedupeKey = entry.channel
          ? `ch:${entry.channel.href.toLowerCase()}`
          : `q:${clean.toLowerCase()}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        results.push(entry);
      }
      return results;
    } catch {
      return [];
    }
  }

  async function fetchYouTubeSuggestions(query) {
    const q = (query || "").trim();
    if (!q) return [];

    const cacheKey = q.toLowerCase();
    if (cache.has(cacheKey)) {
      return cache.get(cacheKey);
    }

    try {
      const response = await fetch(`${SUGGEST_ENDPOINT}${encodeURIComponent(q)}`, {
        method: "GET",
        credentials: "omit",
      });
      if (!response.ok) return [];
      const text = await response.text();
      const suggestions = parseSuggestionsPayload(text);

      if (cache.size >= MAX_CACHE) {
        const oldestKey = cache.keys().next().value;
        cache.delete(oldestKey);
      }
      cache.set(cacheKey, suggestions);
      return suggestions;
    } catch {
      return [];
    }
  }

  // ---------- Chrome Event Listeners ----------

  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
      const prev = changes[STORAGE_KEY].oldValue || {};
      const next = changes[STORAGE_KEY].newValue || {};

      // Start/update/clear Ghost timer when ghostMode or ghostTimer changes
      const turnedOn = !prev.ghostMode && Boolean(next.ghostMode);
      const timerChangedWhileOn = Boolean(next.ghostMode) && prev.ghostTimer !== next.ghostTimer;
      const turnedOff = Boolean(prev.ghostMode) && !next.ghostMode;

      const classTurnedOn = !prev.classMode && Boolean(next.classMode);
      const classTimerChangedWhileOn = Boolean(next.classMode) && prev.classModeTimer !== next.classModeTimer;
      const classTurnedOff = Boolean(prev.classMode) && !next.classMode;

      const handleTimer = async () => {
        if (turnedOff || !next.ghostMode) {
          await writeGhostUntilMs(0);
        } else if (turnedOn || timerChangedWhileOn) {
          const mins = Number(next.ghostTimer);
          if (Number.isFinite(mins) && mins > 0) {
            await writeGhostUntilMs(Date.now() + mins * 60 * 1000);
          } else {
            await writeGhostUntilMs(0);
          }
        }

        if (classTurnedOff || !next.classMode) {
          await writeClassUntilMs(0);
        } else if (classTurnedOn || classTimerChangedWhileOn) {
          const mins = Number(next.classModeTimer);
          if (Number.isFinite(mins) && mins > 0) {
            await writeClassUntilMs(Date.now() + mins * 60 * 1000);
          } else {
            await writeClassUntilMs(0);
          }
        }

        await syncGhostDnrState(next);
      };

      void handleTimer();
    });
  }

  if (typeof chrome !== "undefined" && chrome.alarms && chrome.alarms.onAlarm) {
    chrome.alarms.onAlarm.addListener((alarm) => {
      if (alarm && alarm.name === GHOST_ALARM_NAME) {
        void syncGhostDnrState();
      } else if (alarm && alarm.name === CLASS_ALARM_NAME) {
        void expireClassTimerIfNeeded();
      }
    });
  }

  if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.onRemoved) {
    chrome.tabs.onRemoved.addListener((tabId) => {
      if (ghostTabIds.delete(tabId)) {
        void applyTabGhostRules();
      }
    });
  }

  if (typeof chrome !== "undefined" && chrome.runtime) {
    if (chrome.runtime.onInstalled) {
      chrome.runtime.onInstalled.addListener(() => {
        void syncGhostDnrState();
      });
    }
    if (chrome.runtime.onStartup) {
      chrome.runtime.onStartup.addListener(() => {
        void syncGhostDnrState();
      });
    }
    if (chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
        if (!message || typeof message !== "object") return false;

        if (message.type === "ytd-suggest") {
          fetchYouTubeSuggestions(message.query).then(
            (suggestions) => sendResponse({ suggestions }),
            () => sendResponse({ suggestions: [] })
          );
          return true;
        }

        if (message.type === "ytd-ghost-tab") {
          const tabId = sender && sender.tab && sender.tab.id;
          if (typeof tabId === "number") {
            if (message.active) ghostTabIds.add(tabId);
            else ghostTabIds.delete(tabId);
            applyTabGhostRules().then(
              () => sendResponse({ ok: true }),
              () => sendResponse({ ok: false })
            );
            return true;
          }
          sendResponse({ ok: false });
          return false;
        }

        if (message.type === "ytd-ghost-sync") {
          syncGhostDnrState().then(
            (state) => sendResponse(state),
            () => sendResponse({ active: false, untilMs: 0 })
          );
          return true;
        }

        return false;
      });
    }
  }

  // DNR rules persist across service-worker sleeps and are synced on install, startup,
  // storage changes, alarms, and explicit ytd-ghost-sync messages — no wake-up churn needed.

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      GHOST_BLOCK_PATTERNS,
      GHOST_ANONYMIZE_PATTERNS,
      buildGhostRules,
      parseSuggestionsPayload,
      fetchYouTubeSuggestions,
    };
  }
})();
