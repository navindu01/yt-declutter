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

  const { scanAndTagDOM, isChannelRootPath, isChannelPath } = classifierApi;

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
  let internalSnapBackInProgress = false;
  let attachedVideoEl = null;
  let videoHooksController = null;
  let cachedLiveVideoId = "";
  let cachedIsLive = false;
  let lastAppliedAutoVideoId = "";
  let lastAllowedPlaybackRate = 1;
  let classUntilMs = 0;
  let lastSerializedClassState = "";
  let modeTimerIntervalId = 0;

  const SESSION_GHOST_VIDEOS_KEY = "__yt_declutter_ghost_videos_v1__";
  let ghostUntilMs = 0;
  let ghostChannels = [];
  let lastPathname = location.pathname;
  let searchOpenedVideoId = "";
  let lastTabGhostSent = null;
  let lastGhostHistorySaveMs = 0;
  let lastClickedMenuVideoId = "";

  function readPerVideoGhostIds() {
    try {
      const raw = globalThis.sessionStorage && globalThis.sessionStorage.getItem(SESSION_GHOST_VIDEOS_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return new Set(Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : []);
    } catch {
      return new Set();
    }
  }

  const perVideoGhostIds = readPerVideoGhostIds();

  function savePerVideoGhostIds() {
    try {
      if (globalThis.sessionStorage) {
        globalThis.sessionStorage.setItem(
          SESSION_GHOST_VIDEOS_KEY,
          JSON.stringify(Array.from(perVideoGhostIds).slice(-64))
        );
      }
    } catch {
      // Ignore storage errors
    }
  }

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
      if (
        serialized !== lastSerializedClassState &&
        typeof chrome !== "undefined" &&
        chrome.storage &&
        chrome.storage.local
      ) {
        lastSerializedClassState = serialized;
        chrome.storage.local.set({ [modesApi.CLASS_STATE_STORAGE_KEY]: serialized });
      }
    } catch {
      // Ignore storage errors
    }
  }

  function syncClassStateFromSharedStorage() {
    if (!classEngine || !modesApi || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return;
    }
    chrome.storage.local.get(
      [modesApi.CLASS_STATE_STORAGE_KEY, modesApi.CLASS_TIMER_STORAGE_KEY],
      (res) => {
        const saved = res && res[modesApi.CLASS_STATE_STORAGE_KEY];
        if (typeof saved === "string" && saved && saved !== lastSerializedClassState) {
          lastSerializedClassState = saved;
          classEngine.restoreState(saved, Date.now(), Number(currentSettings.classModeSkipWindow) || 10);
          syncClassDomAttributes();
          enforceClassModeLockOnRoute();
        }
        const until = Number(res && res[modesApi.CLASS_TIMER_STORAGE_KEY]);
        classUntilMs = Number.isFinite(until) && until > 0 ? until : 0;
        syncModeRefreshTimer();
        if (mountedUi) mountedUi.updateBadges(getModeStatus());
      }
    );
  }

  function isAdPlaying() {
    return Boolean(
      document.querySelector(
        ".html5-video-player.ad-showing, .html5-video-player.ad-interrupting, .ytp-ad-player-overlay"
      )
    );
  }

  function getNextPlaylistVideoUrl() {
    const curList = modesApi && modesApi.extractPlaylistIdFromUrl(location.href);
    if (!curList) return "";
    const nextBtn = document.querySelector(".ytp-next-button[href]");
    const href = nextBtn && nextBtn.getAttribute("href");
    if (href && href.includes(`list=${curList}`)) {
      return href;
    }
    return "";
  }

  function isClassModeActive() {
    if (!classEngine || !currentSettings.enabled) return false;
    return Boolean(currentSettings.classMode || classEngine.isSingleVideoActive());
  }

  function setAttrIfChanged(el, name, value) {
    if (!el) return;
    const str = String(value);
    if (el.getAttribute(name) !== str) {
      el.setAttribute(name, str);
    }
  }

  function syncClassDomAttributes() {
    const html = document.documentElement;
    if (!html) return;
    const active = isClassModeActive();
    const fullscreenLocked = Boolean(
      active &&
        currentSettings.classModeFullscreenOnly &&
        classEngine &&
        classEngine.isLocked() &&
        getCurrentVideoId() === classEngine.getLockedVideoId()
    );
    setAttrIfChanged(html, "data-ytd-class-active", active);
    setAttrIfChanged(html, "data-ytd-class-fullscreen-locked", fullscreenLocked);
  }

  function getCurrentVideoId() {
    if (!modesApi) return null;
    return modesApi.extractVideoIdFromUrl(location.href);
  }

  function isLiveStreamPage(videoId) {
    const vid = videoId || getCurrentVideoId() || "";
    if (vid && vid === cachedLiveVideoId) {
      return cachedIsLive;
    }
    const live = Boolean(
      document.querySelector("ytd-watch-flexy .ytp-live-badge[disabled], ytd-watch-flexy .ytp-live")
    );
    if (vid) {
      cachedLiveVideoId = vid;
      cachedIsLive = live;
    }
    return live;
  }

  function syncModeRefreshTimer() {
    const needsTimer = Boolean(
      (currentSettings.ghostMode && ghostUntilMs > 0) ||
        (currentSettings.classMode && classUntilMs > 0)
    );
    if (needsTimer && !modeTimerIntervalId) {
      modeTimerIntervalId = window.setInterval(() => {
        if (currentSettings.ghostMode && ghostUntilMs > 0) {
          computeGhostState();
        }
        if (mountedUi) mountedUi.updateBadges(getModeStatus());
        syncModeRefreshTimer();
      }, 30000);
    } else if (!needsTimer && modeTimerIntervalId) {
      clearInterval(modeTimerIntervalId);
      modeTimerIntervalId = 0;
    }
  }

  function getCurrentChannelInfo() {
    if (location.pathname.startsWith("/watch")) {
      const anchor = document.querySelector(
        "ytd-watch-metadata ytd-channel-name a[href], ytd-video-owner-renderer ytd-channel-name a[href]"
      );
      const name = ((anchor && anchor.textContent) || "").trim();
      const href = (anchor && anchor.getAttribute("href")) || "";
      const handle = href.startsWith("/@") ? href.slice(1) : "";
      if (name || handle) return { name: name || handle, handle };
    }
    if (/^\/(@[^/]+|channel\/[^/]+|c\/[^/]+)/i.test(location.pathname)) {
      const titleEl = document.querySelector(
        'ytd-browse[page-subtype="channels"] .yt-page-header-view-model__page-header-title, ytd-browse[page-subtype="channels"] #channel-name #text'
      );
      const name = ((titleEl && titleEl.textContent) || "").trim();
      const m = location.pathname.match(/^\/(@[^/]+)/);
      const handle = m ? m[1] : "";
      if (name || handle) return { name: name || handle, handle };
    }
    return null;
  }

  function getCurrentVideoMetadata() {
    const titleEl = document.querySelector(
      "ytd-watch-metadata h1 yt-formatted-string, ytd-watch-metadata h1, #title h1"
    );
    const ch = getCurrentChannelInfo();
    return {
      title: ((titleEl && titleEl.textContent) || document.title.replace(/ - YouTube$/, "")).trim(),
      channelName: (ch && ch.name) || "",
      channelHandle: (ch && ch.handle) || "",
    };
  }

  // ---------- Ghost Channels Storage Helpers ----------

  function loadGhostChannels() {
    if (!modesApi) return Promise.resolve([]);
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        resolve(ghostChannels);
        return;
      }
      chrome.storage.local.get(modesApi.GHOST_CHANNELS_STORAGE_KEY, (res) => {
        ghostChannels = modesApi.sanitizeGhostChannels(res && res[modesApi.GHOST_CHANNELS_STORAGE_KEY]);
        resolve(ghostChannels);
      });
    });
  }

  function writeGhostChannels(list) {
    if (!modesApi) return Promise.resolve([]);
    ghostChannels = modesApi.sanitizeGhostChannels(list);
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        resolve(ghostChannels);
        return;
      }
      chrome.storage.local.set({ [modesApi.GHOST_CHANNELS_STORAGE_KEY]: ghostChannels }, () => {
        syncTabGhostRule();
        resolve(ghostChannels);
      });
    });
  }

  async function toggleCurrentGhostChannel() {
    const ch = getCurrentChannelInfo();
    if (!ch || !modesApi) return ghostChannels;
    const list = await loadGhostChannels();
    if (modesApi.matchesGhostChannel(list, ch.name, ch.handle)) {
      const next = await writeGhostChannels(modesApi.removeGhostChannel(list, ch.handle || ch.name));
      showThrottledToast(`removed ${ch.handle || ch.name} from auto-ghost`, true);
      return next;
    }
    const next = await writeGhostChannels(modesApi.upsertGhostChannel(list, ch));
    showThrottledToast(`auto-ghosting ${ch.handle || ch.name}`, true);
    return next;
  }

  async function removeGhostChannelByKey(key) {
    if (!modesApi) return ghostChannels;
    const list = await loadGhostChannels();
    return writeGhostChannels(modesApi.removeGhostChannel(list, key));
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
    const vid = getCurrentVideoId();
    if (vid && perVideoGhostIds.has(vid)) {
      return { active: true, reason: "video" };
    }
    if (currentSettings.ghostAutoShorts && location.pathname.startsWith("/shorts")) {
      return { active: true, reason: "shorts" };
    }
    if (currentSettings.ghostAutoSearch && vid && vid === searchOpenedVideoId) {
      return { active: true, reason: "search" };
    }
    if (vid && modesApi && ghostChannels.length > 0) {
      const ch = getCurrentChannelInfo();
      if (ch && modesApi.matchesGhostChannel(ghostChannels, ch.name, ch.handle)) {
        perVideoGhostIds.add(vid);
        savePerVideoGhostIds();
        return { active: true, reason: "channel" };
      }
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
    syncPlayerButtons();
    if (mountedUi) {
      mountedUi.updateBadges(getModeStatus());
    }
  }

  function syncGhostTimerFromStorage() {
    if (!modesApi || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get(modesApi.GHOST_TIMER_STORAGE_KEY, (res) => {
      const val = Number(res && res[modesApi.GHOST_TIMER_STORAGE_KEY]);
      ghostUntilMs = Number.isFinite(val) && val > 0 ? val : 0;
      syncModeRefreshTimer();
      if (mountedUi) mountedUi.updateBadges(getModeStatus());
    });
  }

  function getModeStatus() {
    const ghost = computeGhostState();
    const remainingMin =
      ghost.active && ghost.reason === "session" && ghostUntilMs > Date.now()
        ? Math.ceil((ghostUntilMs - Date.now()) / 60000)
        : 0;
    const classActive = isClassModeActive();
    const classRemainingMin =
      classActive && currentSettings.classMode && classUntilMs > Date.now()
        ? Math.ceil((classUntilMs - Date.now()) / 60000)
        : 0;
    const maxSkips = Number(currentSettings.classModeMaxSkips) || 0;
    const winMin = Number(currentSettings.classModeSkipWindow) || 10;
    const classSkipsLeft = classEngine
      ? classEngine.getRemainingSkips(Date.now(), maxSkips, winMin)
      : maxSkips;
    const classNextResetMs = classEngine ? classEngine.getNextSkipResetMs(Date.now(), winMin) : 0;

    return {
      ghostActive: ghost.active,
      ghostReason: ghost.reason,
      ghostRemainingMin: remainingMin,
      classActive,
      classLocked: Boolean(classActive && classEngine && classEngine.isLocked()),
      classSingleVideo: Boolean(classEngine && classEngine.isSingleVideoActive()),
      classPlaylistId: (classEngine && classEngine.getLockedPlaylistId()) || "",
      classProgressPct: classEngine ? classEngine.getProgressPercent() : 0,
      classRemainingMin,
      classSkipQuotaEnabled: Boolean(currentSettings.classModeSkipQuota),
      classSkipsLeft,
      classNextResetMs,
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

  function startTimedGhost(minutes) {
    const mins = String(minutes);
    ghostUntilMs = Date.now() + Number(minutes) * 60000;
    commitSettings({ ghostMode: true, ghostTimer: mins });
    syncTabGhostRule();
    showThrottledToast(`ghost mode on for ${minutes}m`, true);
  }

  function playVideoInGhostMode(videoId, resumeSec = 0) {
    if (!videoId) return;
    perVideoGhostIds.add(videoId);
    savePerVideoGhostIds();
    lastTabGhostSent = null;
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        chrome.runtime.sendMessage({ type: "ytd-ghost-tab", active: true }, () => {
          void (chrome.runtime && chrome.runtime.lastError);
        });
      } catch {
        // Ignore
      }
    }
    showThrottledToast("opening in ghost mode", true);
    const url = resumeSec >= 5 ? `/watch?v=${videoId}&t=${resumeSec}s` : `/watch?v=${videoId}`;
    window.location.assign(url);
  }

  function toggleGhostFromPlayerButton() {
    if (currentSettings.ghostMode) {
      toggleGhostMode();
      return;
    }
    const vid = getCurrentVideoId();
    if (vid && perVideoGhostIds.has(vid)) {
      perVideoGhostIds.delete(vid);
      savePerVideoGhostIds();
      syncTabGhostRule();
      showThrottledToast("ghost protection off for this video", true);
      return;
    }
    toggleGhostMode();
  }

  function startTimedClass(minutes) {
    const mins = String(minutes);
    classUntilMs = Date.now() + Number(minutes) * 60000;
    commitSettings({ classMode: true, classModeTimer: mins });
    syncClassDomAttributes();
    showThrottledToast(`class mode timer set for ${minutes}m`, true);
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
  }

  function forceUnlockClassMode() {
    if (!classEngine) return;
    classEngine.resetAll();
    classUntilMs = 0;
    persistClassState();
    commitSettings({ classMode: false });
    syncClassDomAttributes();
    syncPlayerButtons();
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
    showThrottledToast("class mode unlocked", true);
  }

  function exitClassAfterComplete() {
    if (!classEngine) return;
    classEngine.resetAll();
    classUntilMs = 0;
    persistClassState();
    commitSettings({ classMode: false });
    syncClassDomAttributes();
    syncPlayerButtons();
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
    showThrottledToast("class mode off", true);
  }

  function handleClassVideoCompleted() {
    const nextPlaylistUrl = currentSettings.classModePlaylistLock ? getNextPlaylistVideoUrl() : "";
    const wasSingleOnly = !currentSettings.classMode;
    persistClassState();
    syncClassDomAttributes();
    syncPlayerButtons();
    if (mountedUi) {
      mountedUi.updateBadges(getModeStatus());
      if (wasSingleOnly) {
        mountedUi.toast("video completed · class mode finished");
      } else {
        mountedUi.openClassCompletePrompt({ nextPlaylistUrl });
      }
    }
  }

  function toggleClassMode() {
    if (!classEngine) return;
    if (isClassModeActive()) {
      if (currentSettings.classModeLockVideo && (classEngine.isLocked() || classEngine.isSingleVideoActive())) {
        showThrottledToast("finish the current video before turning class mode off", true);
        return;
      }
      classEngine.resetAll();
      persistClassState();
      commitSettings({ classMode: false });
      syncClassDomAttributes();
      showThrottledToast("class mode off", true);
    } else {
      commitSettings({ classMode: true });
      const vid = getCurrentVideoId();
      if (vid && currentSettings.classModeLockVideo) {
        classEngine.lockVideoIfUnlocked(vid, isLiveStreamPage());
        persistClassState();
      }
      syncClassDomAttributes();
      applyClassModeVideoControls(attachedVideoEl);
      showThrottledToast("class mode on", true);
    }
    syncPlayerButtons();
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
  }

  function toggleClassForCurrentVideo() {
    if (!classEngine) return;
    if (isClassModeActive()) {
      if (currentSettings.classModeLockVideo && (classEngine.isLocked() || classEngine.isSingleVideoActive())) {
        showThrottledToast("finish the current video before turning class mode off", true);
        return;
      }
      toggleClassMode();
      return;
    }
    const vid = getCurrentVideoId();
    if (!vid) {
      showThrottledToast("open a video first to start class mode", true);
      return;
    }
    classEngine.startSingleVideoMode(vid, isLiveStreamPage());
    persistClassState();
    syncClassDomAttributes();
    applyClassModeVideoControls(attachedVideoEl);
    syncPlayerButtons();
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
    showThrottledToast("class mode locked for this video", true);
  }

  function playVideoInClassMode(videoId) {
    if (!classEngine || !videoId) return;
    if (isClassModeActive() && currentSettings.classModeLockVideo && classEngine.shouldBlockVideoSwitch(videoId)) {
      showThrottledToast("finish the current video before switching (class mode)", true);
      return;
    }
    classEngine.startSingleVideoMode(videoId, false);
    persistClassState();
    syncClassDomAttributes();
    showThrottledToast("opening in class mode", true);
    window.location.assign(`/watch?v=${videoId}`);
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
    const parts = [
      classEngine.isSingleVideoActive()
        ? "1-video lock"
        : classEngine.isLocked()
        ? "locked on current video"
        : "ready",
    ];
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
    showThrottledToast("resuming locked video (class mode)", true);
    window.setTimeout(() => {
      classRedirectInProgress = false;
    }, 1200);
    window.location.assign(url);
  }

  function enforceClassModeLockOnRoute() {
    syncClassDomAttributes();
    if (!isClassModeActive()) return;

    // Block Shorts completely when hiding distractions in Class Mode
    if (currentSettings.classModeHideDistractions && location.pathname.startsWith("/shorts")) {
      showThrottledToast("shorts are blocked in class mode", true);
      if (currentSettings.classModeLockVideo && classEngine.isLocked()) {
        redirectToLockedVideo();
      } else {
        window.location.assign("/");
      }
      return;
    }

    if (!currentSettings.classModeLockVideo || !classEngine.isLocked()) {
      return;
    }
    const vid = getCurrentVideoId();
    if (classEngine.shouldBlockVideoSwitch(vid)) {
      redirectToLockedVideo();
    }
  }

  function applyClassModeVideoControls(video, opts) {
    if (!isClassModeActive() || !video || !modesApi) return;
    const checkSpeedmaster = Boolean(opts && opts.checkSpeedmaster);

    // Speed cap (pure numeric check — zero DOM queries)
    if (modesApi.exceedsMaxSpeed(video.playbackRate, currentSettings.classModeMaxSpeed)) {
      const cap = modesApi.clampPlaybackSpeed(video.playbackRate, currentSettings.classModeMaxSpeed);
      video.playbackRate = cap;
      lastAllowedPlaybackRate = cap;
      showThrottledToast(`speed capped at ${modesApi.formatSpeed(cap)} in class mode`);
    } else if (currentSettings.classModeDisableHold2x) {
      // Only query speedmaster UI on ratechange when rate hits ~2x (avoids getComputedStyle on every timeupdate)
      if (checkSpeedmaster && video.playbackRate >= 1.99) {
        const speedmaster = document.querySelector(".ytp-speedmaster-user-edu");
        const speedmasterVisible = Boolean(
          speedmaster &&
            speedmaster.offsetParent !== null &&
            window.getComputedStyle(speedmaster).visibility !== "hidden"
        );
        if (speedmasterVisible) {
          video.playbackRate = lastAllowedPlaybackRate <= 1.5 ? lastAllowedPlaybackRate : 1;
          showThrottledToast("hold-for-2x disabled in class mode");
        }
      } else if (video.playbackRate < 1.99) {
        lastAllowedPlaybackRate = video.playbackRate;
      }
    }

    // Per-video one-shot controls (autoplay off, auto-mute, auto-captions)
    const vid = getCurrentVideoId();
    if (vid && vid !== lastAppliedAutoVideoId) {
      lastAppliedAutoVideoId = vid;
      if (currentSettings.classModeHideDistractions) {
        const autonav = document.querySelector('.ytp-autonav-toggle-button[aria-checked="true"]');
        if (autonav && typeof autonav.click === "function") {
          autonav.click();
        }
      }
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
    if (internalSnapBackInProgress || !video) return;

    // Zero-cost fast path when neither Class Mode nor Ghost local history could possibly be active
    const classActive = isClassModeActive();
    const mayRecordGhost = Boolean(
      currentSettings.enabled &&
        currentSettings.ghostLocalHistory &&
        (currentSettings.ghostMode ||
          perVideoGhostIds.size > 0 ||
          currentSettings.ghostAutoShorts ||
          currentSettings.ghostAutoSearch ||
          ghostChannels.length > 0)
    );
    if (!classActive && !mayRecordGhost) return;

    if (isAdPlaying()) return;
    const vid = getCurrentVideoId();
    if (!vid) return;

    // Ghost Mode local history periodic save (throttled to every 10s before calling computeGhostState)
    if (mayRecordGhost) {
      const now = Date.now();
      if (now - lastGhostHistorySaveMs >= 10000) {
        const ghost = computeGhostState();
        if (ghost.active) {
          lastGhostHistorySaveMs = now;
          void recordGhostHistory(vid, video);
        }
      }
    }

    // Class Mode enforcement
    if (!classActive || !classEngine || !modesApi) return;

    // Record active playlist for course-mode lock when watching inside a playlist
    if (currentSettings.classModePlaylistLock && !classEngine.getLockedPlaylistId()) {
      const listId = modesApi.extractPlaylistIdFromUrl(location.href);
      if (listId) {
        classEngine.setLockedPlaylistId(listId);
      }
    }

    applyClassModeVideoControls(video);

    const videoTimeMs = Number.isFinite(video.currentTime) ? Math.round(video.currentTime * 1000) : 0;
    const videoLengthMs = Number.isFinite(video.duration) ? Math.round(video.duration * 1000) : 0;
    const now = Date.now();

    const decision = classEngine.onVideoTimeTick({
      videoId: vid,
      videoTimeMs,
      videoLengthMs,
      isLive: isLiveStreamPage(vid),
      playbackSpeed: video.playbackRate || 1,
      nowWallMs: now,
      enforceSkipQuota: Boolean(currentSettings.classModeSkipQuota),
      enforceVideoLock: Boolean(currentSettings.classModeLockVideo),
      maxSkips: Number(currentSettings.classModeMaxSkips) || 0,
      windowMinutes: Number(currentSettings.classModeSkipWindow) || 10,
    });

    if (decision.shouldSnapBack) {
      internalSnapBackInProgress = true;
      try {
        video.currentTime = decision.snapBackToMs / 1000;
      } finally {
        window.setTimeout(() => {
          internalSnapBackInProgress = false;
        }, 80);
      }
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
      handleClassVideoCompleted();
    } else if (now - lastClassPersistMs >= 10000) {
      lastClassPersistMs = now;
      persistClassState();
    }

    syncClassDomAttributes();
    if (mountedUi) mountedUi.updateBadges(getModeStatus());
  }

  function attachVideoHooks() {
    const video = document.querySelector("video.html5-main-video, ytd-watch-flexy video");
    if (!video || video === attachedVideoEl) return;
    if (videoHooksController) {
      videoHooksController.abort();
    }
    videoHooksController = typeof AbortController !== "undefined" ? new AbortController() : null;
    const listenerOpts = videoHooksController ? { signal: videoHooksController.signal } : undefined;
    attachedVideoEl = video;

    video.addEventListener("timeupdate", () => handleVideoTimeTick(video), listenerOpts);
    video.addEventListener("seeking", () => handleVideoTimeTick(video), listenerOpts);
    video.addEventListener(
      "ratechange",
      () => applyClassModeVideoControls(video, { checkSpeedmaster: true }),
      listenerOpts
    );
    video.addEventListener(
      "playing",
      () => {
        const vid = getCurrentVideoId();
        cachedLiveVideoId = "";
        syncTabGhostRule();
        if (vid && computeGhostState().active && currentSettings.ghostLocalHistory) {
          lastGhostHistorySaveMs = Date.now();
          void recordGhostHistory(vid, video);
        }
        applyClassModeVideoControls(video, { checkSpeedmaster: true });
        syncClassDomAttributes();
      },
      listenerOpts
    );
    video.addEventListener(
      "ended",
      () => {
        if (isAdPlaying()) return;
        if (classEngine && classEngine.onPlaybackEnded(getCurrentVideoId())) {
          handleClassVideoCompleted();
        }
      },
      listenerOpts
    );
    video.addEventListener(
      "error",
      () => {
        if (classEngine && classEngine.onPlaybackError(getCurrentVideoId())) {
          persistClassState();
          syncClassDomAttributes();
          syncPlayerButtons();
          if (mountedUi) mountedUi.updateBadges(getModeStatus());
        }
      },
      listenerOpts
    );
  }

  // ---------- In-Player Ghost & Class Buttons (Morphe player bar controls) ----------

  const GHOST_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V10a7 7 0 0 1 14 0v9l-2.3-1.6L14.3 19 12 17.4 9.7 19l-2.4-1.6Z"/><circle cx="9.5" cy="10.5" r="0.9" fill="currentColor" stroke="none"/><circle cx="14.5" cy="10.5" r="0.9" fill="currentColor" stroke="none"/></svg>';
  const CLASS_SVG =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4L2 9l10 5 10-5-10-5Z"/><path d="M6 11.2V16c0 1.4 2.7 2.8 6 2.8s6-1.4 6-2.8v-4.8"/></svg>';

  function syncPlayerButtons() {
    const controls = document.querySelector(".ytp-right-controls");
    if (!controls) return;

    const showGhostBtn = Boolean(currentSettings.enabled && currentSettings.ghostPlayerButton);
    const showClassBtn = Boolean(currentSettings.enabled && currentSettings.classModePlayerButton);

    let ghostBtn = controls.querySelector(".ytd-player-ghost-btn");
    if (!showGhostBtn) {
      if (ghostBtn) ghostBtn.remove();
    } else {
      if (!ghostBtn) {
        ghostBtn = document.createElement("button");
        ghostBtn.type = "button";
        ghostBtn.className = "ytp-button ytd-player-btn ytd-player-ghost-btn";
        ghostBtn.innerHTML = GHOST_SVG;
        ghostBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.shiftKey && mountedUi) {
            void mountedUi.openGhostHistory();
          } else {
            toggleGhostFromPlayerButton();
          }
        });
        ghostBtn.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (mountedUi) void mountedUi.openGhostHistory();
        });
        controls.prepend(ghostBtn);
      }
      const gActive = computeGhostState().active;
      ghostBtn.dataset.active = String(gActive);
      ghostBtn.title = gActive
        ? "Ghost mode active (click to toggle · right-click for history & timer)"
        : "Ghost mode off (click to enable · right-click for history & timer)";
    }

    let classBtn = controls.querySelector(".ytd-player-class-btn");
    if (!showClassBtn) {
      if (classBtn) classBtn.remove();
    } else {
      if (!classBtn) {
        classBtn = document.createElement("button");
        classBtn.type = "button";
        classBtn.className = "ytp-button ytd-player-btn ytd-player-class-btn";
        classBtn.innerHTML = CLASS_SVG;
        classBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          toggleClassForCurrentVideo();
        });
        controls.prepend(classBtn);
      }
      const cActive = isClassModeActive();
      classBtn.dataset.active = String(cActive);
      classBtn.title = cActive
        ? "Class mode active (locked until video finishes)"
        : "Lock this video in Class mode";
    }
  }

  // ---------- Native 3-Dot Video Menu Actions ("Play in Ghost mode" / "Play in Class mode") ----------

  function extractVideoIdFromCard(el) {
    if (!el || !modesApi) return null;
    const card = el.closest(
      "ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer, ytd-playlist-video-renderer, yt-lockup-view-model"
    );
    if (!card) return null;
    const link = card.querySelector('a[href*="/watch?v="], a[href*="/shorts/"]');
    return link ? modesApi.extractVideoIdFromUrl(link.getAttribute("href")) : null;
  }

  function injectVideoMenuActions() {
    const vid = lastClickedMenuVideoId;
    if (!vid || !currentSettings.enabled) return;
    if (!currentSettings.ghostMenuAction && !currentSettings.classModePlayerButton) return;

    const listbox = document.querySelector(
      "ytd-popup-container ytd-menu-popup-renderer tp-yt-paper-listbox#items"
    );
    if (!listbox || listbox.offsetParent === null) return;

    // Remove previous injected items if menu was reused for a different video
    for (const old of listbox.querySelectorAll(".ytd-menu-action-item")) {
      if (old.dataset.vid !== vid) old.remove();
    }

    const dismissMenu = () => {
      document.body.click();
    };

    if (currentSettings.ghostMenuAction && !listbox.querySelector('[data-ytd-menu="ghost"]')) {
      const ghostRow = document.createElement("div");
      ghostRow.className = "ytd-menu-action-item";
      ghostRow.dataset.ytdMenu = "ghost";
      ghostRow.dataset.vid = vid;
      ghostRow.setAttribute("role", "menuitem");
      ghostRow.innerHTML = `${GHOST_SVG}<span>Play in Ghost mode</span>`;
      ghostRow.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dismissMenu();
        playVideoInGhostMode(vid, 0);
      });
      listbox.append(ghostRow);
    }

    if (currentSettings.classModePlayerButton && !listbox.querySelector('[data-ytd-menu="class"]')) {
      const classRow = document.createElement("div");
      classRow.className = "ytd-menu-action-item";
      classRow.dataset.ytdMenu = "class";
      classRow.dataset.vid = vid;
      classRow.setAttribute("role", "menuitem");
      classRow.innerHTML = `${CLASS_SVG}<span>Play in Class mode</span>`;
      classRow.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dismissMenu();
        playVideoInClassMode(vid);
      });
      listbox.append(classRow);
    }
  }

  // Track video 3-dot clicks, enforce Class Mode lock on link clicks, and immediate lock on video click
  document.addEventListener(
    "click",
    (e) => {
      const target = e.target;
      if (target && target.closest) {
        const menuTrigger = target.closest(
          "ytd-menu-renderer #button, ytd-menu-renderer button, .yt-lockup-metadata-view-model__menu-button button"
        );
        if (menuTrigger) {
          const cardVid = extractVideoIdFromCard(menuTrigger);
          lastClickedMenuVideoId = cardVid || "";
          if (cardVid) {
            window.setTimeout(injectVideoMenuActions, 40);
            window.setTimeout(injectVideoMenuActions, 150);
          }
        }
      }

      if (!isClassModeActive()) return;

      const anchor = target && target.closest && target.closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href") || "";

      // Block Shorts links in Class Mode
      if (currentSettings.classModeHideDistractions && href.startsWith("/shorts")) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showThrottledToast("shorts are blocked in class mode", true);
        return;
      }

      const targetVid = modesApi && modesApi.extractVideoIdFromUrl(href);
      if (currentSettings.classModeLockVideo) {
        if (classEngine.isLocked()) {
          if (targetVid && classEngine.shouldBlockVideoSwitch(targetVid)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            showThrottledToast("finish the current video before switching (class mode)", true);
            return;
          }
          if (!targetVid && currentSettings.classModeFullscreenOnly) {
            e.preventDefault();
            e.stopImmediatePropagation();
            showThrottledToast("navigation locked while in class fullscreen focus", true);
            return;
          }
        } else if (targetVid) {
          // Lock immediately as soon as a video is clicked in global Class Mode
          classEngine.lockVideoIfUnlocked(targetVid, false);
          persistClassState();
          syncClassDomAttributes();
        }
      }
    },
    true
  );

  // Block keyboard scrubbing (0-9) and speed-up past cap (Shift+>) in Class Mode
  window.addEventListener(
    "keydown",
    (e) => {
      if (!isClassModeActive()) return;
      const t = e.composedPath && e.composedPath()[0];
      if (t && (t.isContentEditable || /^(input|textarea|select)$/i.test(t.tagName || ""))) return;

      if (currentSettings.classModeSkipQuota && !e.ctrlKey && !e.metaKey && !e.altKey && /^[0-9]$/.test(e.key)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showThrottledToast("number-key scrubbing blocked in class mode");
        return;
      }

      if (e.key === ">" && currentSettings.classModeMaxSpeed !== "unlimited") {
        const cap = modesApi && modesApi.parseSpeedCap(currentSettings.classModeMaxSpeed);
        if (cap > 0 && attachedVideoEl && attachedVideoEl.playbackRate >= cap - 0.01) {
          e.preventDefault();
          e.stopImmediatePropagation();
          showThrottledToast(`speed capped at ${modesApi.formatSpeed(cap)} in class mode`);
        }
        return;
      }

      // Block held Spacebar 2x speedmaster gesture
      if (currentSettings.classModeDisableHold2x && e.code === "Space" && e.repeat) {
        e.preventDefault();
        e.stopImmediatePropagation();
        showThrottledToast("hold-for-2x disabled in class mode");
      }
    },
    true
  );

  // Block mouse/pointer long-press 2x speedmaster on the video player
  let holdGuardTimer = 0;
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!isClassModeActive() || !currentSettings.classModeDisableHold2x) return;
      const inPlayer = e.target && e.target.closest && e.target.closest(".html5-video-player");
      const inControls = e.target && e.target.closest && e.target.closest(".ytp-chrome-bottom, .ytp-chrome-top");
      if (!inPlayer || inControls) return;
      clearTimeout(holdGuardTimer);
      holdGuardTimer = window.setTimeout(() => {
        if (attachedVideoEl && attachedVideoEl.playbackRate >= 1.99) {
          attachedVideoEl.playbackRate = lastAllowedPlaybackRate <= 1.5 ? lastAllowedPlaybackRate : 1;
          showThrottledToast("hold-for-2x disabled in class mode");
        }
      }, 320);
    },
    true
  );
  for (const evt of ["pointerup", "pointercancel"]) {
    document.addEventListener(evt, () => clearTimeout(holdGuardTimer), true);
  }

  restoreClassState();
  void loadGhostChannels();

  function applySettingsToDocument(settings) {
    const html = document.documentElement;
    if (!html) return;

    const clean = sanitizeSettings(settings);
    currentSettings = clean;
    for (const [key, attr] of Object.entries(SETTING_ATTRIBUTE_MAP)) {
      setAttrIfChanged(html, attr, clean[key]);
    }
    syncClassDomAttributes();
    syncModeRefreshTimer();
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

  function syncLiveChatState() {
    const html = document.documentElement;
    if (!html) return;
    if (!location.pathname.startsWith("/watch")) {
      setAttrIfChanged(html, "data-ytd-has-live-chat", false);
      return;
    }

    const chatFrame = document.querySelector("ytd-watch-flexy ytd-live-chat-frame");
    const hideLiveChat = Boolean(
      currentSettings.enabled &&
        (currentSettings.hideWatchLiveChat ||
          currentSettings.watchFocus ||
          (isClassModeActive() && currentSettings.classModeHideDistractions))
    );

    if (!chatFrame) {
      setAttrIfChanged(html, "data-ytd-has-live-chat", false);
      return;
    }

    const isExpanded = !chatFrame.hasAttribute("collapsed");
    setAttrIfChanged(html, "data-ytd-has-live-chat", isExpanded && !hideLiveChat);

    // RAM optimization: unload hidden live-chat iframe (saves 50-150MB of WebSocket/DOM memory)
    const iframe = chatFrame.querySelector("iframe#chatframe, iframe");
    if (!iframe) return;
    if (hideLiveChat) {
      const currentSrc = iframe.getAttribute("src") || "";
      if (currentSrc && currentSrc !== "about:blank") {
        iframe.dataset.ytdSavedSrc = currentSrc;
        iframe.setAttribute("src", "about:blank");
      }
    } else if (iframe.dataset.ytdSavedSrc) {
      const saved = iframe.dataset.ytdSavedSrc;
      delete iframe.dataset.ytdSavedSrc;
      iframe.setAttribute("src", saved);
    }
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
      if (video.autoplay) {
        video.autoplay = false;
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

  const SCAN_THROTTLE_MS = 160;
  let scanTimer = 0;
  const dirtyRegions = {
    topbar: true,
    sidebar: true,
    watch: true,
    channel: true,
    player: true,
    menu: false,
  };

  function runScan() {
    scanTimer = 0;
    const pathname = location.pathname;
    const isWatchRoute = pathname.startsWith("/watch");
    const isShortsRoute = pathname.startsWith("/shorts");
    const isChannelRoute = isChannelPath ? isChannelPath(pathname) : isChannelRootPath(pathname);

    const runTopbar = dirtyRegions.topbar && !currentSettings.hideTopBar;
    const runSidebar = dirtyRegions.sidebar && currentSettings.sidebarMode === "youtube";
    const runWatch =
      dirtyRegions.watch &&
      isWatchRoute &&
      currentSettings.minimalWatchActions &&
      !currentSettings.hideWatchActions;
    const runChannel = dirtyRegions.channel && isChannelRoute;
    const runPlayer = dirtyRegions.player && (isWatchRoute || isShortsRoute);
    const runMenu = dirtyRegions.menu && Boolean(lastClickedMenuVideoId);

    dirtyRegions.topbar = false;
    dirtyRegions.sidebar = false;
    dirtyRegions.watch = false;
    dirtyRegions.channel = false;
    dirtyRegions.player = false;
    dirtyRegions.menu = false;

    if (runTopbar || runSidebar || runWatch || runChannel) {
      scanAndTagDOM(document, {
        topbar: runTopbar,
        sidebar: runSidebar,
        watch: runWatch,
        channel: runChannel,
      });
    }

    if (runSidebar || currentSettings.sidebarMode !== "youtube") {
      syncSidebarSearch();
    }
    if (runChannel) {
      pauseChannelTrailers();
      maybeOpenChannelVideosTab();
    }
    if (runPlayer || (isWatchRoute && !attachedVideoEl)) {
      attachVideoHooks();
      syncPlayerButtons();
      syncLiveChatState();
    }
    if (runMenu) {
      injectVideoMenuActions();
    }
    if (runPlayer || runWatch || runChannel) {
      syncTabGhostRule();
    }
  }

  function scheduleScan(flags, immediate = false) {
    if (!flags) {
      dirtyRegions.topbar = true;
      dirtyRegions.sidebar = true;
      dirtyRegions.watch = true;
      dirtyRegions.channel = true;
      dirtyRegions.player = true;
      dirtyRegions.menu = Boolean(lastClickedMenuVideoId);
    } else {
      if (flags.topbar) dirtyRegions.topbar = true;
      if (flags.sidebar) dirtyRegions.sidebar = true;
      if (flags.watch) dirtyRegions.watch = true;
      if (flags.channel) dirtyRegions.channel = true;
      if (flags.player) dirtyRegions.player = true;
      if (flags.menu) dirtyRegions.menu = true;
    }

    if (immediate) {
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = 0;
      }
      runScan();
      return;
    }

    if (scanTimer) return;
    scanTimer = window.setTimeout(runScan, SCAN_THROTTLE_MS);
  }

  function classifyMutationTarget(target) {
    if (!target || target.nodeType !== 1) return null;
    const tag = target.tagName;
    if (tag === "YT-DECLUTTER-UI") return null;

    // Ignore high-frequency regions we never classify (video HUD/captions, comments, feed card grids)
    if (
      target.closest(
        "yt-declutter-ui, .ytp-caption-window-container, .ytp-tooltip, .ytp-progress-bar-container, ytd-comments, ytd-comment-thread-renderer"
      )
    ) {
      return null;
    }

    if (tag === "YTD-APP" || tag === "YTD-PAGE-MANAGER") {
      return { topbar: true, sidebar: true, watch: true, channel: true, player: true };
    }
    if (target.closest("ytd-popup-container")) {
      return lastClickedMenuVideoId ? { menu: true } : null;
    }
    if (target.closest("ytd-guide-renderer, ytd-mini-guide-renderer")) {
      return currentSettings.sidebarMode === "youtube" ? { sidebar: true } : null;
    }
    if (target.closest("ytd-masthead")) {
      return !currentSettings.hideTopBar ? { topbar: true } : null;
    }
    if (target.closest("ytd-watch-metadata") || target.id === "below") {
      return { watch: true };
    }
    if (target.closest("ytd-live-chat-frame, #chat-container, .ytp-right-controls")) {
      return { player: true };
    }
    if (target.id === "secondary" && location.pathname.startsWith("/watch")) {
      return { player: true };
    }
    if (target.closest('ytd-browse[page-subtype="channels"]')) {
      // Ignore infinite-scroll video grid additions inside a channel's Videos tab
      if (target.closest("ytd-rich-grid-row, ytd-grid-renderer")) {
        return null;
      }
      return { channel: true };
    }
    if (target.closest("ytd-watch-flexy")) {
      if (
        !attachedVideoEl ||
        !attachedVideoEl.isConnected ||
        !document.querySelector(".ytd-player-btn")
      ) {
        return { player: true, watch: true };
      }
      return null;
    }
    return null;
  }

  function startObserver() {
    if (!document.documentElement || typeof MutationObserver === "undefined") {
      return;
    }

    const observer = new MutationObserver((mutations) => {
      let anyDirty = false;
      for (const mutation of mutations) {
        if (!mutation.addedNodes || mutation.addedNodes.length === 0) continue;
        const flags = classifyMutationTarget(mutation.target);
        if (flags) {
          if (flags.topbar) dirtyRegions.topbar = true;
          if (flags.sidebar) dirtyRegions.sidebar = true;
          if (flags.watch) dirtyRegions.watch = true;
          if (flags.channel) dirtyRegions.channel = true;
          if (flags.player) dirtyRegions.player = true;
          if (flags.menu) dirtyRegions.menu = true;
          anyDirty = true;
        }
      }
      if (anyDirty && !scanTimer) {
        scanTimer = window.setTimeout(runScan, SCAN_THROTTLE_MS);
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
      startTimedGhost,
      playVideoInGhost: playVideoInGhostMode,
      toggleClassMode,
      startTimedClass,
      forceUnlockClass: forceUnlockClassMode,
      exitClassAfterComplete,
      showClassStatus,
      getModeStatus,
      loadGhostHistory,
      removeGhostHistory,
      clearGhostHistory,
      loadGhostChannels,
      removeGhostChannel: removeGhostChannelByKey,
      toggleCurrentGhostChannel,
      getCurrentChannel: getCurrentChannelInfo,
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
  syncClassStateFromSharedStorage();

  // 2. Load authoritative settings from chrome.storage.sync
  loadSettings().then((settings) => {
    if (!settings.classMode && classEngine && classEngine.isLocked() && !classEngine.isSingleVideoActive()) {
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
      if (areaName === "local" && modesApi) {
        if (changes[modesApi.GHOST_TIMER_STORAGE_KEY]) {
          const val = Number(changes[modesApi.GHOST_TIMER_STORAGE_KEY].newValue);
          ghostUntilMs = Number.isFinite(val) && val > 0 ? val : 0;
          syncModeRefreshTimer();
          if (mountedUi) mountedUi.updateBadges(getModeStatus());
        }
        if (changes[modesApi.GHOST_CHANNELS_STORAGE_KEY]) {
          ghostChannels = modesApi.sanitizeGhostChannels(changes[modesApi.GHOST_CHANNELS_STORAGE_KEY].newValue);
          syncTabGhostRule();
        }
        if (changes[modesApi.CLASS_TIMER_STORAGE_KEY]) {
          const val = Number(changes[modesApi.CLASS_TIMER_STORAGE_KEY].newValue);
          classUntilMs = Number.isFinite(val) && val > 0 ? val : 0;
          syncModeRefreshTimer();
          if (mountedUi) mountedUi.updateBadges(getModeStatus());
        }
        if (changes[modesApi.CLASS_STATE_STORAGE_KEY] && classEngine) {
          const nextState = changes[modesApi.CLASS_STATE_STORAGE_KEY].newValue || "";
          if (nextState !== lastSerializedClassState) {
            lastSerializedClassState = nextState;
            if (!nextState) {
              classEngine.resetAll();
            } else {
              classEngine.restoreState(nextState, Date.now(), Number(currentSettings.classModeSkipWindow) || 10);
            }
            syncClassDomAttributes();
            syncPlayerButtons();
            enforceClassModeLockOnRoute();
            if (mountedUi) mountedUi.updateBadges(getModeStatus());
          }
        }
        return;
      }
      if (areaName !== "sync" || !changes[STORAGE_KEY]) return;
      const prevClassMode = Boolean(currentSettings.classMode);
      const next = sanitizeSettings(changes[STORAGE_KEY].newValue);
      if (prevClassMode && !next.classMode && classEngine && classEngine.isLocked()) {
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
  function bootPage() {
    mountOnce();
    scheduleScan(null, true);
    syncTabGhostRule();
    enforceClassModeLockOnRoute();
    startObserver();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootPage, { once: true });
  } else {
    bootPage();
  }

  const onRouteChange = () => {
    const newPath = location.pathname;
    const vid = getCurrentVideoId();
    cachedLiveVideoId = "";
    if (lastPathname === "/results" && vid && currentSettings.ghostAutoSearch) {
      searchOpenedVideoId = vid;
    } else if (!vid || vid !== searchOpenedVideoId) {
      searchOpenedVideoId = "";
    }
    lastPathname = newPath;

    enforceClassModeLockOnRoute();
    syncTabGhostRule();
    scheduleScan(null, true);
    if (mountedUi) mountedUi.route();
  };

  window.addEventListener("yt-navigate-finish", onRouteChange);
  window.addEventListener("yt-page-data-updated", onRouteChange);
  window.addEventListener("yt-guide-data-updated", () => scheduleScan({ sidebar: true }));
  window.addEventListener("popstate", onRouteChange);
})(typeof globalThis !== "undefined" ? globalThis : window);
