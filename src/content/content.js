(function initContentScript(root) {
  "use strict";

  const ytDeclutter = root.YTDeclutter || {};
  const settingsApi = ytDeclutter.settings;
  const classifierApi = ytDeclutter.classifier;
  const modesApi = ytDeclutter.modes;
  const uiApi = ytDeclutter.ui;

  if (!settingsApi || !classifierApi) {
    return;
  }

  const {
    STORAGE_KEY,
    DEFAULT_SETTINGS,
    SETTING_ATTRIBUTE_MAP,
    sanitizeSettings,
    loadSettings,
    saveSettings,
    readCachedSettings,
    writeCachedSettings,
  } = settingsApi;

  const { scanAndTagDOM, isChannelRootPath } = classifierApi;

  let currentSettings = readCachedSettings();
  let mountedUi = null;
  let lastRedirectedChannelRoot = "";

  // ============================================================================
  // Class Mode & Ghost Mode Runtime State
  // ============================================================================

  const classEngine = modesApi ? new modesApi.ClassModeEngine() : null;
  let lastClassToastMs = 0;
  let lastClassPersistMs = 0;
  let classRedirectInProgress = false;
  let attachedVideoEl = null;
  let lastAppliedAutoVideoId = "";

  let ghostUntilMs = 0;
  let lastPathname = location.pathname;
  let searchOpenedVideoId = "";
  let lastTabGhostSent = null;
  let lastGhostHistorySaveMs = 0;

  function showThrottledToast(msg, immediate = false) {
    if (!mountedUi) return;
    const now = Date.now();
    if (!immediate && now - lastClassToastMs < 1800) return;
    lastClassToastMs = now;
    mountedUi.toast(msg);
  }

  function restoreClassState() {
    if (!classEngine || !modesApi) return;
    try {
      const saved = globalThis.localStorage && globalThis.localStorage.getItem(modesApi.CLASS_STATE_LOCAL_KEY);
      if (saved) {
        classEngine.restoreState(saved, Date.now(), Number(currentSettings.classModeSkipWindow) || 10);
      }
    } catch {
      // Ignore storage errors
    }
  }

  function persistClassState() {
    if (!classEngine || !modesApi) return;
    try {
      const serialized = classEngine.serializeState(
        Date.now(),
        Number(currentSettings.classModeSkipWindow) || 10
      );
      if (globalThis.localStorage) {
        if (serialized) {
          globalThis.localStorage.setItem(modesApi.CLASS_STATE_LOCAL_KEY, serialized);
        } else {
          globalThis.localStorage.removeItem(modesApi.CLASS_STATE_LOCAL_KEY);
        }
      }
    } catch {
      // Ignore storage errors
    }
  }

  function isClassModeActive() {
    return Boolean(classEngine && currentSettings.enabled && currentSettings.classMode);
  }

  function getCurrentVideoId() {
    if (!modesApi) return null;
    return modesApi.extractVideoIdFromUrl(location.href);
  }

  function isLiveStreamPage() {
    return Boolean(
      document.querySelector("ytd-watch-flexy .ytp-live-badge[disabled]") ||
        document.querySelector("ytd-watch-flexy .ytp-live")
    );
  }

  function getCurrentVideoMetadata() {
    const titleEl = document.querySelector(
      "ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1, #title h1"
    );
    const channelEl = document.querySelector(
      "ytd-watch-metadata ytd-channel-name a, ytd-video-owner-renderer ytd-channel-name a"
    );
    return {
      title: ((titleEl && titleEl.textContent) || document.title.replace(/ - YouTube$/, "")).trim(),
      channelName: ((channelEl && channelEl.textContent) || "").trim(),
    };
  }

  // ---------- Ghost History Storage Helpers ----------

  function loadGhostHistory() {
    if (!modesApi) return Promise.resolve([]);
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        resolve([]);
        return;
      }
      chrome.storage.local.get(modesApi.GHOST_HISTORY_STORAGE_KEY, (res) => {
        resolve(modesApi.sanitizeGhostHistory(res && res[modesApi.GHOST_HISTORY_STORAGE_KEY]));
      });
    });
  }

  function writeGhostHistory(list) {
    if (!modesApi) return Promise.resolve([]);
    const clean = modesApi.sanitizeGhostHistory(list);
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        resolve(clean);
        return;
      }
      chrome.storage.local.set({ [modesApi.GHOST_HISTORY_STORAGE_KEY]: clean }, () => {
        resolve(clean);
      });
    });
  }

  async function recordGhostHistory(videoId, videoEl) {
    if (!modesApi || !currentSettings.ghostLocalHistory || !videoId) return;
    const meta = getCurrentVideoMetadata();
    const posMs = videoEl && Number.isFinite(videoEl.currentTime) ? Math.round(videoEl.currentTime * 1000) : 0;
    const durMs = videoEl && Number.isFinite(videoEl.duration) ? Math.round(videoEl.duration * 1000) : 0;
    const existing = await loadGhostHistory();
    const updated = modesApi.upsertGhostHistoryEntry(existing, {
      videoId,
      title: meta.title,
      channelName: meta.channelName,
      positionMs: posMs,
      durationMs: durMs,
      watchedAtMs: Date.now(),
    });
    await writeGhostHistory(updated);
  }

  async function removeGhostHistory(videoId) {
    const existing = await loadGhostHistory();
    return writeGhostHistory(existing.filter((item) => item.videoId !== videoId));
  }

  async function clearGhostHistory() {
    return writeGhostHistory([]);
  }

  // ---------- Ghost Mode Status & Per-Tab Protection ----------

  function computeGhostState() {
    if (!currentSettings.enabled) {
      return { active: false, reason: "" };
    }
    if (currentSettings.ghostMode) {
      if (ghostUntilMs > 0 && Date.now() >= ghostUntilMs) {
        ghostUntilMs = 0;
        commitSettings({ ghostMode: false });
        return { active: false, reason: "" };
      }
      return { active: true, reason: "session" };
    }
    if (currentSettings.ghostAutoShorts && location.pathname.startsWith("/shorts")) {
      return { active: true, reason: "shorts" };
    }
    const vid = getCurrentVideoId();
    if (currentSettings.ghostAutoSearch && vid && vid === searchOpenedVideoId) {
      return { active: true, reason: "search" };
    }
    return { active: false, reason: "" };
  }

  function syncTabGhostRule() {
    const state = computeGhostState();
    const needsTabRule = state.active && state.reason !== "session";
    if (needsTabRule !== lastTabGhostSent) {
      lastTabGhostSent = needsTabRule;
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        try {
          chrome.runtime.sendMessage({ type: "ytd-ghost-tab", active: needsTabRule }, () => {
            void (chrome.runtime && chrome.runtime.lastError);
          });
        } catch {
          // Ignore messaging errors
        }
      }
    }
    if (mountedUi) {
      mountedUi.updateBadges(getModeStatus());
    }
  }

  function syncGhostTimerFromStorage() {
    if (!modesApi || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(modesApi.GHOST_TIMER_STORAGE_KEY, (res) => {
      const val = Number(res && res[modesApi.GHOST_TIMER_STORAGE_KEY]);
      ghostUntilMs = Number.isFinite(val) && val > 0 ? val : 0;
      if (mountedUi) mountedUi.updateBadges(getModeStatus());
    });
  }

  function getModeStatus() {
    const ghost = computeGhostState();
    const remainingMin =
      ghost.active && ghost.reason === "session" && ghostUntilMs > Date.now()
        ? Math.ceil((ghostUntilMs - Date.now()) / 60000)
        : 0;
    return {
      ghostActive: ghost.active,
      ghostReason: ghost.reason,
      ghostRemainingMin: remainingMin,
      classActive: isClassModeActive(),
      classLocked: Boolean(isClassModeActive() && classEngine && classEngine.isLocked()),
    };
  }

  function toggleGhostMode() {
    const next = !currentSettings.ghostMode;
    commitSettings({ ghostMode: next });
    if (next && currentSettings.ghostTimer !== "off") {
      const mins = Number(currentSettings.ghostTimer);
      ghostUntilMs = Number.isFinite(mins) && mins > 0 ? Date.now() + mins * 60000 : 0;
    } else if (!next) {
      ghostUntilMs = 0;
    }
    syncTabGhostRule();
    showThrottledToast(
      next
        ? ghostUntilMs > 0
          ? `ghost mode on (${currentSettings.ghostTimer}m)`
          : "ghost mode on"
        : "ghost mode off",
      true
    );
  }

  function toggleClassMode() {
    if (!classEngine) return;
    if (currentSettings.classMode) {
      if (currentSettings.classModeLockVideo && classEngine.isLocked()) {
        showThrottledToast("finish the current video before turning class mode off", true);
        return;
      }
      classEngine.resetAll();
      persistClassState();
      commitSettings({ classMode: false });
      showThrottledToast("class mode off", true);
    } else {
      commitSettings({ classMode: true });
      const vid = getCurrentVideoId();
      if (vid && currentSettings.classModeLockVideo) {
        classEngine.lockVideoIfUnlocked(vid, isLiveStreamPage());
        persistClassState();
      }
      applyClassModeVideoControls(attachedVideoEl);
      showThrottledToast("class mode on", true);
    }
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
  }

  function showClassStatus() {
    if (!classEngine || !modesApi) return;
    if (!isClassModeActive()) {
      showThrottledToast("class mode is off", true);
      return;
    }
    const maxSkips = Number(currentSettings.classModeMaxSkips) || 0;
    const winMin = Number(currentSettings.classModeSkipWindow) || 10;
    const rem = classEngine.getRemainingSkips(Date.now(), maxSkips, winMin);
    const parts = [classEngine.isLocked() ? "locked on current video" : "ready"];
    if (currentSettings.classModeSkipQuota) {
      parts.push(`${rem}/${maxSkips} skips left`);
    }
    if (currentSettings.classModeMaxSpeed !== "unlimited") {
      parts.push(`max ${currentSettings.classModeMaxSpeed}x`);
    }
    showThrottledToast(`class mode · ${parts.join(" · ")}`, true);
  }

  // ---------- Class Mode Playback & Lock Enforcement ----------

  function redirectToLockedVideo() {
    if (!classEngine || !classEngine.isLocked() || classRedirectInProgress) return;
    const lockedId = classEngine.getLockedVideoId();
    if (!lockedId) return;
    classRedirectInProgress = true;
    const sec = classEngine.getLockedResumeSeconds();
    const url = sec > 0 ? `/watch?v=${lockedId}&t=${sec}s` : `/watch?v=${lockedId}`;
    showThrottledToast("finish the current video before switching (class mode)", true);
    window.setTimeout(() => {
      classRedirectInProgress = false;
    }, 1200);
    window.location.assign(url);
  }

  function enforceClassModeLockOnRoute() {
    if (!isClassModeActive() || !currentSettings.classModeLockVideo || !classEngine.isLocked()) {
      return;
    }
    const vid = getCurrentVideoId();
    if (classEngine.shouldBlockVideoSwitch(vid)) {
      redirectToLockedVideo();
    }
  }

  function applyClassModeVideoControls(video) {
    if (!isClassModeActive() || !video || !modesApi) return;

    // Speed cap
    if (modesApi.exceedsMaxSpeed(video.playbackRate, currentSettings.classModeMaxSpeed)) {
      const cap = modesApi.clampPlaybackSpeed(video.playbackRate, currentSettings.classModeMaxSpeed);
      video.playbackRate = cap;
      showThrottledToast(`speed capped at ${modesApi.formatSpeed(cap)} in class mode`);
    }

    // Disable hold-for-2x speedmaster gesture
    if (currentSettings.classModeDisableHold2x) {
      const speedmasterActive = Boolean(
        document.querySelector(".ytp-speedmaster-user-edu[style*='display: block'], .ytp-speedmaster-user-edu:not([style*='display: none'])")
      );
      if (speedmasterActive && video.playbackRate >= 1.99) {
        const cap = modesApi.parseSpeedCap(currentSettings.classModeMaxSpeed);
        video.playbackRate = cap > 0 ? Math.min(1, cap) : 1;
        showThrottledToast("hold-for-2x disabled in class mode");
      }
    }

    // Disable autoplay toggle when hiding distractions
    if (currentSettings.classModeHideDistractions) {
      const autonav = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
      if (autonav && typeof autonav.click === "function") {
        autonav.click();
      }
    }

    // Per-video auto-mute & auto-captions
    const vid = getCurrentVideoId();
    if (vid && vid !== lastAppliedAutoVideoId) {
      lastAppliedAutoVideoId = vid;
      if (currentSettings.classModeAutoMute && !video.muted) {
        video.muted = true;
      }
      if (currentSettings.classModeAutoCaptions) {
        const ccBtn = document.querySelector('.ytp-subtitles-button[aria-pressed="false"]');
        if (ccBtn && typeof ccBtn.click === "function") {
          ccBtn.click();
        }
      }
    }
  }

  function handleVideoTimeTick(video) {
    const vid = getCurrentVideoId();
    if (!vid || !video) return;

    // Ghost Mode local history periodic save
    const ghost = computeGhostState();
    if (ghost.active && currentSettings.ghostLocalHistory) {
      const now = Date.now();
      if (now - lastGhostHistorySaveMs >= 10000) {
        lastGhostHistorySaveMs = now;
        void recordGhostHistory(vid, video);
      }
    }

    // Class Mode enforcement
    if (!isClassModeActive() || !classEngine || !modesApi) return;

    applyClassModeVideoControls(video);

    const videoTimeMs = Number.isFinite(video.currentTime) ? Math.round(video.currentTime * 1000) : 0;
    const videoLengthMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
    const now = Date.now();

    const decision = classEngine.onVideoTimeTick({
      videoId: vid,
      videoTimeMs,
      videoLengthMs,
      isLive: isLiveStreamPage(),
      playbackSpeed: video.playbackRate || 1,
      nowWallMs: now,
      enforceSkipQuota: Boolean(currentSettings.classModeSkipQuota),
      enforceVideoLock: Boolean(currentSettings.classModeLockVideo),
      maxSkips: Number(currentSettings.classModeMaxSkips) || 0,
      windowMinutes: Number(currentSettings.classModeSkipWindow) || 10,
    });

    if (decision.shouldSnapBack) {
      video.currentTime = decision.snapBackToMs / 1000;
      if (decision.type === modesApi.DecisionType.BLOCK_SCRUB_AHEAD) {
        showThrottledToast("forward scrubbing blocked in class mode");
      } else {
        const resetStr =
          decision.nextResetInMs > 0
            ? ` · resets in ${modesApi.formatCountdown(decision.nextResetInMs)}`
            : "";
        showThrottledToast(`skip limit reached${resetStr}`);
      }
      persistClassState();
    } else if (decision.type === modesApi.DecisionType.SKIP_ALLOWED) {
      showThrottledToast(
        `${decision.remainingSkips} ${decision.remainingSkips === 1 ? "skip" : "skips"} left`
      );
      persistClassState();
    } else if (decision.type === modesApi.DecisionType.COMPLETED) {
      persistClassState();
      showThrottledToast("video completed · class mode unlocked", true);
      if (mountedUi) mountedUi.updateBadges(getModeStatus());
    } else if (now - lastClassPersistMs >= 10000) {
      lastClassPersistMs = now;
      persistClassState();
    }

    if (mountedUi) mountedUi.updateBadges(getModeStatus());
  }

  function attachVideoHooks() {
    const video = document.querySelector("video.html5-main-video, ytd-watch-flexy video");
    if (!video || video === attachedVideoEl) return;
    attachedVideoEl = video;

    video.addEventListener("timeupdate", () => handleVideoTimeTick(video));
    video.addEventListener("seeking", () => handleVideoTimeTick(video));
    video.addEventListener("ratechange", () => applyClassModeVideoControls(video));
    video.addEventListener("playing", () => {
      const vid = getCurrentVideoId();
      if (vid && computeGhostState().active && currentSettings.ghostLocalHistory) {
        lastGhostHistorySaveMs = Date.now();
        void recordGhostHistory(vid, video);
      }
      applyClassModeVideoControls(video);
    });
    video.addEventListener("ended", () => {
      if (classEngine && classEngine.onPlaybackEnded(getCurrentVideoId())) {
        persistClassState();
        showThrottledToast("video completed · class mode unlocked", true);
        if (mountedUi) mountedUi.updateBadges(getModeStatus());
      }
    });
    video.addEventListener("error", () => {
      if (classEngine && classEngine.onPlaybackError(getCurrentVideoId())) {
        persistClassState();
        if (mountedUi) mountedUi.updateBadges(getModeStatus());
      }
    });
  }

  // Intercept clicks on other videos while Class Mode has a video locked
  document.addEventListener(
    "click",
    (e) => {
      if (!isClassModeActive() || !currentSettings.classModeLockVideo || !classEngine.isLocked()) {
        return;
      }
      const anchor = e.target && e.target.closest && e.target.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      const targetVid = modesApi && modesApi.extractVideoIdFromUrl(href);
      if (targetVid && classEngine.shouldBlockVideoSwitch(targetVid)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showThrottledToast("finish the current video before switching (class mode)", true);
      }
    },
    true
  );

  restoreClassState();

  function applySettingsToDocument(settings) {
    const html = document.documentElement;
    if (!html) return;

    const clean = sanitizeSettings(settings);
    currentSettings = clean;
    for (const [key, attr] of Object.entries(SETTING_ATTRIBUTE_MAP)) {
      html.setAttribute(attr, String(clean[key]));
    }
    if (mountedUi) {
      mountedUi.update(clean);
    }
  }

  function commitSettings(nextPartial) {
    const merged = sanitizeSettings({ ...currentSettings, ...nextPartial });
    applySettingsToDocument(merged);
    writeCachedSettings(merged);
    void saveSettings(merged);
    scheduleScan();
    return merged;
  }

  function navigateToPath(path) {
    if (!path) return;
    // Prefer clicking an existing YouTube SPA link for instant zero-reload navigation
    const candidates = document.querySelectorAll(
      `ytd-guide-renderer a#endpoint[href="${path}"], ytd-mini-guide-renderer a#endpoint[href="${path}"], ytd-masthead a[href="${path}"]`
    );
    if (candidates.length > 0 && typeof candidates[0].click === "function") {
      candidates[0].click();
      return;
    }
    window.location.assign(path);
  }

  function searchYouTube(query) {
    const trimmed = (query || "").trim();
    if (!trimmed) return;
    window.location.assign(`/results?search_query=${encodeURIComponent(trimmed)}`);
  }

  function fetchSuggestions(query) {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.runtime || !chrome.runtime.sendMessage) {
        resolve([]);
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: "ytd-suggest", query }, (response) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve([]);
            return;
          }
          resolve(Array.isArray(response && response.suggestions) ? response.suggestions : []);
        });
      } catch {
        resolve([]);
      }
    });
  }

  function readSubscribedChannels() {
    const entries = document.querySelectorAll(
      'ytd-guide-renderer [data-ytd-role="sidebar-subscriptions"] ytd-guide-entry-renderer'
    );
    const seen = new Set();
    const channels = [];

    for (const entry of entries) {
      const anchor = entry.querySelector("a#endpoint[href]");
      const href = anchor && anchor.getAttribute("href");
      if (!href || seen.has(href)) continue;
      if (
        href === "/feed/subscriptions" ||
        href === "/feed/channels" ||
        (!href.startsWith("/@") && !href.startsWith("/channel/") && !href.startsWith("/c/"))
      ) {
        continue;
      }

      const titleEl = entry.querySelector("yt-formatted-string.title, .title");
      const name = ((titleEl && titleEl.textContent) || (anchor && anchor.getAttribute("title")) || "").trim();
      if (!name) continue;

      const img = entry.querySelector("img");
      const avatar = (img && img.getAttribute("src")) || "";
      const handle = href.startsWith("/@") ? href.slice(1) : "";

      seen.add(href);
      channels.push({ name, handle, href, avatar });
    }

    return channels;
  }

  function syncSidebarSearch() {
    const shouldShow = Boolean(
      currentSettings.enabled &&
        currentSettings.searchInSidebar &&
        currentSettings.sidebarMode === "youtube"
    );
    const existing = document.querySelector(".ytd-sidebar-search-item");

    if (!shouldShow) {
      if (existing) existing.remove();
      return;
    }

    const primaryItems = document.querySelector(
      "ytd-guide-renderer #sections > ytd-guide-section-renderer #items"
    );
    if (!primaryItems) return;

    let item = existing;
    if (!item) {
      item = document.createElement("a");
      item.className = "ytd-sidebar-search-item";
      item.href = "#search";
      item.setAttribute("role", "button");
      item.setAttribute("aria-label", "Search YouTube");

      item.innerHTML =
        '<svg class="ytd-search-icon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="10.5" cy="10.5" r="6.5"></circle>' +
        '<line x1="15.5" y1="15.5" x2="20" y2="20"></line>' +
        "</svg>" +
        '<span class="title">Search</span>';

      item.addEventListener("click", (e) => {
        e.preventDefault();
        if (mountedUi) mountedUi.open();
      });

      item.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (mountedUi) mountedUi.open();
        }
      });
    }

    if (item.parentElement !== primaryItems || primaryItems.firstElementChild !== item) {
      primaryItems.prepend(item);
    }

    item.toggleAttribute("active", location.pathname === "/results");
  }

  function pauseChannelTrailers() {
    if (!currentSettings.enabled || !currentSettings.hideChannelTrailer) return;
    const videos = document.querySelectorAll(
      'ytd-browse[page-subtype="channels"] ytd-channel-video-player-renderer video, ytd-browse[page-subtype="channels"] ytd-channel-featured-content-renderer video'
    );
    for (const video of videos) {
      if (!video.paused) {
        video.pause();
      }
      if (!video.muted) {
        video.muted = true;
      }
    }
  }

  function maybeOpenChannelVideosTab() {
    const pathname = location.pathname;
    if (!isChannelRootPath(pathname)) {
      lastRedirectedChannelRoot = "";
      return;
    }
    if (!currentSettings.enabled || !currentSettings.channelDefaultVideos) return;
    const normalizedRoot = pathname.replace(/\/+$/, "").toLowerCase();
    if (lastRedirectedChannelRoot === normalizedRoot) return;

    const tabs = document.querySelectorAll(
      'ytd-browse[page-subtype="channels"] yt-tab-shape, ytd-browse[page-subtype="channels"] tp-yt-paper-tab'
    );
    let videosTab = null;
    for (const tab of tabs) {
      const tabTitle = (tab.getAttribute("tab-title") || tab.textContent || "").trim();
      if (/^videos$/i.test(tabTitle)) {
        videosTab = tab;
        break;
      }
    }
    if (!videosTab) return;

    lastRedirectedChannelRoot = normalizedRoot;
    videosTab.click();
  }

  function toggleEnabledWithToast() {
    const nextEnabled = !currentSettings.enabled;
    commitSettings({ enabled: nextEnabled });
    if (mountedUi) {
      mountedUi.toast(
        nextEnabled ? "yt declutter on" : "yt declutter off",
        nextEnabled
          ? undefined
          : {
              label: "undo",
              run: () => commitSettings({ enabled: true }),
            }
      );
    }
  }

  let scanScheduled = false;
  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;

    const run = () => {
      scanScheduled = false;
      scanAndTagDOM(document);
      syncSidebarSearch();
      pauseChannelTrailers();
      maybeOpenChannelVideosTab();
      attachVideoHooks();
      syncTabGhostRule();
    };

    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(run);
    } else {
      setTimeout(run, 16);
    }
  }

  function startObserver() {
    if (!document.documentElement || typeof MutationObserver === "undefined") {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.addedNodes && mutation.addedNodes.length > 0) {
          scheduleScan();
          return;
        }
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  }

  function mountOnce() {
    if (mountedUi || !uiApi || !document.documentElement) return;
    mountedUi = uiApi.mountUi({
      getSettings: () => currentSettings,
      toggleEnabled: toggleEnabledWithToast,
      toggleGhostMode,
      toggleClassMode,
      showClassStatus,
      getModeStatus,
      loadGhostHistory,
      removeGhostHistory,
      clearGhostHistory,
      navigate: navigateToPath,
      search: searchYouTube,
      suggest: fetchSuggestions,
      getChannels: readSubscribedChannels,
    });
    mountedUi.update(currentSettings);
    mountedUi.updateBadges(getModeStatus());
  }

  // 1. Immediately apply cached settings at document_start to prevent flicker
  applySettingsToDocument(currentSettings);
  syncGhostTimerFromStorage();

  // 2. Load authoritative settings from chrome.storage.sync
  loadSettings().then((settings) => {
    if (!settings.classMode && classEngine && classEngine.isLocked()) {
      classEngine.resetAll();
      persistClassState();
    }
    applySettingsToDocument(settings);
    writeCachedSettings(settings);
    syncTabGhostRule();
    enforceClassModeLockOnRoute();
    scheduleScan();
  });

  // 3. React live to setting changes from popup or other tabs
  if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === "local" && modesApi && changes[modesApi.GHOST_TIMER_STORAGE_KEY]) {
        const val = Number(changes[modesApi.GHOST_TIMER_STORAGE_KEY].newValue);
        ghostUntilMs = Number.isFinite(val) && val > 0 ? val : 0;
        if (mountedUi) mountedUi.updateBadges(getModeStatus());
        return;
      }
      if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
      const next = sanitizeSettings(changes[STORAGE_KEY].newValue);
      if (!next.classMode && classEngine && classEngine.isLocked()) {
        classEngine.resetAll();
        persistClassState();
      }
      applySettingsToDocument(next);
      writeCachedSettings(next);
      syncTabGhostRule();
      applyClassModeVideoControls(attachedVideoEl);
      scheduleScan();
    });
  }

  // 4. Listen for popup actions
  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ytd-open-palette" && mountedUi) {
        mountedUi.open();
      } else if (msg.type === "ytd-open-ghost-history" && mountedUi) {
        void mountedUi.openGhostHistory();
      } else if (msg.type === "ytd-class-force-unlock" && classEngine) {
        classEngine.resetAll();
        persistClassState();
        if (mountedUi) {
          mountedUi.updateBadges(getModeStatus());
          mountedUi.toast("class mode unlocked");
        }
      }
    });
  }

  // 5. Mount Shadow DOM UI and observe dynamic YouTube SPA renders
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        mountOnce();
        scanAndTagDOM(document);
        syncSidebarSearch();
        pauseChannelTrailers();
        maybeOpenChannelVideosTab();
        attachVideoHooks();
        syncTabGhostRule();
        enforceClassModeLockOnRoute();
        startObserver();
      },
      { once: true }
    );
  } else {
    mountOnce();
    scanAndTagDOM(document);
    syncSidebarSearch();
    pauseChannelTrailers();
    maybeOpenChannelVideosTab();
    attachVideoHooks();
    syncTabGhostRule();
    enforceClassModeLockOnRoute();
    startObserver();
  }

  const onRouteChange = () => {
    const newPath = location.pathname;
    const vid = getCurrentVideoId();
    if (lastPathname === "/results" && vid && currentSettings.ghostAutoSearch) {
      searchOpenedVideoId = vid;
    } else if (!vid || vid !== searchOpenedVideoId) {
      searchOpenedVideoId = "";
    }
    lastPathname = newPath;

    enforceClassModeLockOnRoute();
    syncTabGhostRule();
    scheduleScan();
    if (mountedUi) mountedUi.route();
  };

  // Refresh timed Ghost Mode badge & check expiry every 30s
  window.setInterval(() => {
    if (currentSettings.ghostMode && ghostUntilMs > 0) {
      computeGhostState();
      if (mountedUi) mountedUi.updateBadges(getModeStatus());
    }
  }, 30000);

  window.addEventListener("yt-navigate-finish", onRouteChange);
  window.addEventListener("yt-page-data-updated", onRouteChange);
  window.addEventListener("yt-guide-data-updated", scheduleScan);
  window.addEventListener("popstate", onRouteChange);
})(typeof globalThis !== "undefined" ? globalThis : window);
