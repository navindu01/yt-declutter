(function initModes(root) {
  "use strict";

  // ============================================================================
  // ClassModeMath — faithful JS port of morphytpatch's ClassModeMath.java
  // ============================================================================

  const SKIP_DETECTION_THRESHOLD_MS = 2500;
  const REPLAY_TOLERANCE_MS = 1500;
  const MAX_DOUBLE_TAP_JUMP_MS = 65000;
  const SINGLE_SKIP_MAX_MS = 18000;
  const MULTI_SKIP_UNIT_MS = 10000;
  const COMPLETION_TAIL_MS = 3000;
  const COMPLETION_RATIO = 0.98;
  const SNAP_BACK_COOLDOWN_MS = 1500;
  const PERSISTED_LOCK_TTL_MS = 12 * 60 * 60 * 1000;
  const MIN_MAX_SKIPS = 0;
  const MAX_MAX_SKIPS = 20;
  const MIN_WINDOW_MINUTES = 1;
  const MAX_WINDOW_MINUTES = 30;

  const DecisionType = Object.freeze({
    NORMAL: "NORMAL",
    REWIND_OR_REPLAY: "REWIND_OR_REPLAY",
    SKIP_ALLOWED: "SKIP_ALLOWED",
    BLOCK_QUOTA_EXCEEDED: "BLOCK_QUOTA_EXCEEDED",
    BLOCK_SCRUB_AHEAD: "BLOCK_SCRUB_AHEAD",
    COMPLETED: "COMPLETED",
  });

  function clampMaxSkips(maxSkips) {
    const n = Number(maxSkips);
    if (!Number.isFinite(n)) return 3;
    return Math.max(MIN_MAX_SKIPS, Math.min(MAX_MAX_SKIPS, Math.trunc(n)));
  }

  function clampWindowMinutes(minutes) {
    const n = Number(minutes);
    if (!Number.isFinite(n)) return 10;
    return Math.max(MIN_WINDOW_MINUTES, Math.min(MAX_WINDOW_MINUTES, Math.trunc(n)));
  }

  function windowMinutesToMs(minutes) {
    return clampWindowMinutes(minutes) * 60 * 1000;
  }

  function parseSpeedCap(capSetting) {
    if (!capSetting || capSetting === "unlimited") return 0;
    const n = Number(capSetting);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function clampPlaybackSpeed(speed, capSetting) {
    const cap = parseSpeedCap(capSetting);
    if (cap <= 0 || !Number.isFinite(speed) || speed <= cap) return speed;
    return cap;
  }

  function exceedsMaxSpeed(speed, capSetting) {
    const cap = parseSpeedCap(capSetting);
    if (cap <= 0 || !Number.isFinite(speed)) return false;
    return speed > cap + 0.001;
  }

  function formatSpeed(speed) {
    if (Math.abs(speed - Math.round(speed)) < 0.001) {
      return `${Math.round(speed)}x`;
    }
    return `${speed}x`;
  }

  function computeSkipTokensNeeded(jumpMs) {
    if (jumpMs <= 0) return 0;
    if (jumpMs <= SINGLE_SKIP_MAX_MS) return 1;
    return Math.max(1, Math.round(jumpMs / MULTI_SKIP_UNIT_MS));
  }

  function formatCountdown(durationMs) {
    const totalSeconds = Math.max(1, Math.ceil(durationMs / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes <= 0) return `${seconds}s`;
    if (seconds === 0) return `${minutes}m`;
    return `${minutes}m ${seconds}s`;
  }

  function isRegularVideoCompleted(videoLengthMs, isLive, watchedTimeMs) {
    if (isLive || videoLengthMs <= 0) return false;
    const thresholdMs = Math.min(
      Math.max(0, videoLengthMs - COMPLETION_TAIL_MS),
      Math.round(videoLengthMs * COMPLETION_RATIO)
    );
    return watchedTimeMs >= thresholdMs && watchedTimeMs > 0;
  }

  class ClassModeEngine {
    constructor() {
      this.skipTimestampsMs = [];
      this.resetAll();
    }

    resetAll() {
      this.lockedVideoId = null;
      this.lockedIsLive = false;
      this.lockedPlaylistId = null;
      this.singleVideoId = null;
      this.trackedVideoId = null;
      this.timeInitialized = false;
      this.lastObservedTimeMs = 0;
      this.lastObservedWallMs = 0;
      this.maxAllowedTimeMs = 0;
      this.lastVideoLengthMs = 0;
      this.lastSnapBackWallMs = -10000;
      this.lockedResumeTimeMs = 0;
      this.skipTimestampsMs = [];
    }

    unlockCurrentVideo() {
      this.lockedVideoId = null;
      this.lockedIsLive = false;
      this.singleVideoId = null;
      this.lockedResumeTimeMs = 0;
      this.lastVideoLengthMs = 0;
    }

    getLockedPlaylistId() {
      return this.lockedPlaylistId;
    }

    setLockedPlaylistId(playlistId) {
      this.lockedPlaylistId = playlistId || null;
    }

    getProgressPercent() {
      if (!this.isLocked() || this.lockedIsLive || this.lastVideoLengthMs <= 0) return 0;
      const watched = Math.max(this.lockedResumeTimeMs, this.maxAllowedTimeMs);
      return Math.max(0, Math.min(100, Math.round((watched / this.lastVideoLengthMs) * 100)));
    }

    startSingleVideoMode(videoId, isLive) {
      if (!videoId) return;
      const changed = videoId !== this.lockedVideoId;
      this.singleVideoId = videoId;
      this.lockedVideoId = videoId;
      this.lockedIsLive = Boolean(isLive);
      if (changed) {
        this.lockedResumeTimeMs = 0;
      }
      if (videoId !== this.trackedVideoId) {
        this.trackedVideoId = null;
        this.timeInitialized = false;
      }
    }

    isSingleVideoActive() {
      return Boolean(this.singleVideoId);
    }

    getSingleVideoId() {
      return this.singleVideoId;
    }

    isLocked() {
      return Boolean(this.lockedVideoId);
    }

    isLockedLive() {
      return this.isLocked() && this.lockedIsLive;
    }

    getLockedVideoId() {
      return this.lockedVideoId;
    }

    getLockedResumeSeconds() {
      if (!this.isLocked() || this.lockedIsLive) return 0;
      const posMs =
        this.lockedVideoId === this.trackedVideoId && this.timeInitialized
          ? Math.max(this.lockedResumeTimeMs, this.lastObservedTimeMs)
          : this.lockedResumeTimeMs;
      return posMs >= 2000 ? Math.floor(posMs / 1000) : 0;
    }

    lockVideoIfUnlocked(videoId, isLive) {
      if (!videoId) return;
      if (!this.lockedVideoId) {
        this.lockedVideoId = videoId;
        this.lockedIsLive = Boolean(isLive);
        this.lockedResumeTimeMs = 0;
      } else if (this.lockedVideoId === videoId && isLive) {
        this.lockedIsLive = true;
      }
    }

    shouldBlockVideoSwitch(targetVideoId) {
      if (!this.isLocked()) return false;
      if (!targetVideoId) return true;
      return this.lockedVideoId !== targetVideoId;
    }

    onPlaybackEnded(currentVideoId) {
      if (!this.isLocked() && !this.isSingleVideoActive()) return false;
      const matchesLock =
        this.isLocked() && (!currentVideoId || this.lockedVideoId === currentVideoId);
      const matchesSingle =
        this.isSingleVideoActive() && (!currentVideoId || this.singleVideoId === currentVideoId);
      if (matchesLock || matchesSingle) {
        this.unlockCurrentVideo();
        return true;
      }
      return false;
    }

    onPlaybackError(currentVideoId) {
      return this.onPlaybackEnded(currentVideoId);
    }

    pruneExpiredSkips(nowWallMs, windowMs) {
      while (this.skipTimestampsMs.length > 0) {
        if (nowWallMs - this.skipTimestampsMs[0] >= windowMs) {
          this.skipTimestampsMs.shift();
        } else {
          break;
        }
      }
    }

    getRemainingSkips(nowWallMs, maxSkips, windowMinutes) {
      const clampedMax = clampMaxSkips(maxSkips);
      this.pruneExpiredSkips(nowWallMs, windowMinutesToMs(windowMinutes));
      return Math.max(0, clampedMax - this.skipTimestampsMs.length);
    }

    getNextSkipResetMs(nowWallMs, windowMinutes) {
      const windowMs = windowMinutesToMs(windowMinutes);
      this.pruneExpiredSkips(nowWallMs, windowMs);
      if (this.skipTimestampsMs.length === 0) return 0;
      return Math.max(0, this.skipTimestampsMs[0] + windowMs - nowWallMs);
    }

    serializeState(nowEpochMs, windowMinutes) {
      this.pruneExpiredSkips(nowEpochMs, windowMinutesToMs(windowMinutes));
      if (
        !this.isLocked() &&
        !this.isSingleVideoActive() &&
        !this.lockedPlaylistId &&
        this.skipTimestampsMs.length === 0
      ) {
        return "";
      }
      const resumeMs =
        !this.lockedIsLive && this.isLocked()
          ? this.lockedVideoId === this.trackedVideoId && this.timeInitialized
            ? Math.max(this.lockedResumeTimeMs, this.lastObservedTimeMs)
            : this.lockedResumeTimeMs
          : 0;
      return [
        "v3",
        Math.trunc(nowEpochMs),
        this.lockedVideoId || "",
        this.lockedIsLive ? "1" : "0",
        this.singleVideoId || "",
        this.skipTimestampsMs.join(","),
        Math.max(0, Math.trunc(resumeMs)),
        this.lockedPlaylistId || "",
        Math.max(0, Math.trunc(this.lastVideoLengthMs || 0)),
      ].join("|");
    }

    restoreState(serialized, nowEpochMs, windowMinutes) {
      if (
        !serialized ||
        typeof serialized !== "string" ||
        (!serialized.startsWith("v2|") && !serialized.startsWith("v3|"))
      ) {
        return;
      }
      const parts = serialized.split("|");
      if (parts.length < 6) return;

      const savedAtMs = Number(parts[1]);
      if (!Number.isFinite(savedAtMs) || savedAtMs <= 0 || nowEpochMs < savedAtMs || nowEpochMs - savedAtMs > PERSISTED_LOCK_TTL_MS) {
        return;
      }
      this.lockedVideoId = parts[2] || null;
      this.lockedIsLive = Boolean(parts[2]) && parts[3] === "1";
      this.singleVideoId = parts[4] || null;
      const windowMs = windowMinutesToMs(windowMinutes);
      this.skipTimestampsMs = [];
      if (parts[5]) {
        for (const token of parts[5].split(",")) {
          const ts = Number(token);
          if (Number.isFinite(ts) && ts > 0 && ts <= nowEpochMs && nowEpochMs - ts < windowMs) {
            this.skipTimestampsMs.push(ts);
          }
        }
      }
      const resume = parts.length >= 7 ? Number(parts[6]) : 0;
      this.lockedResumeTimeMs = Number.isFinite(resume) && resume > 0 ? resume : 0;
      this.lockedPlaylistId = parts.length >= 8 && parts[7] ? parts[7] : null;
      const len = parts.length >= 9 ? Number(parts[8]) : 0;
      this.lastVideoLengthMs = Number.isFinite(len) && len > 0 ? len : 0;
    }

    onVideoTimeTick({
      videoId,
      videoTimeMs,
      videoLengthMs,
      isLive,
      playbackSpeed,
      nowWallMs,
      enforceSkipQuota,
      enforceVideoLock,
      maxSkips,
      windowMinutes,
    }) {
      const clampedMax = clampMaxSkips(maxSkips);
      const windowMs = windowMinutesToMs(windowMinutes);
      this.pruneExpiredSkips(nowWallMs, windowMs);

      const makeDecision = (type, snapBackToMs = 0) => ({
        type,
        snapBackToMs,
        shouldSnapBack:
          type === DecisionType.BLOCK_QUOTA_EXCEEDED || type === DecisionType.BLOCK_SCRUB_AHEAD,
        remainingSkips: Math.max(0, clampedMax - this.skipTimestampsMs.length),
        nextResetInMs: this.getNextSkipResetMs(nowWallMs, windowMinutes),
      });

      if (!videoId || videoTimeMs < 0) {
        return makeDecision(DecisionType.NORMAL);
      }

      if (videoLengthMs > 0 && !isLive) {
        this.lastVideoLengthMs = videoLengthMs;
      }

      if (enforceVideoLock) {
        this.lockVideoIfUnlocked(videoId, isLive);
      }

      if (videoId !== this.trackedVideoId || !this.timeInitialized) {
        this.trackedVideoId = videoId;
        this.timeInitialized = true;
        this.lastObservedTimeMs = videoTimeMs;
        this.lastObservedWallMs = nowWallMs;
        this.maxAllowedTimeMs =
          videoId === this.lockedVideoId
            ? Math.max(videoTimeMs, this.lockedResumeTimeMs)
            : videoTimeMs;
        if (videoId === this.lockedVideoId) {
          this.lockedResumeTimeMs = Math.max(this.lockedResumeTimeMs, videoTimeMs);
        }
        return makeDecision(DecisionType.NORMAL);
      }

      if (
        nowWallMs - this.lastSnapBackWallMs < SNAP_BACK_COOLDOWN_MS &&
        videoTimeMs <= this.maxAllowedTimeMs + SKIP_DETECTION_THRESHOLD_MS
      ) {
        this.lastObservedTimeMs = Math.min(videoTimeMs, this.maxAllowedTimeMs);
        this.lastObservedWallMs = nowWallMs;
        return makeDecision(DecisionType.NORMAL);
      }

      const elapsedWallMs = Math.max(0, nowWallMs - this.lastObservedWallMs);
      const effectiveSpeed = Math.max(1, Math.min(8, Number.isFinite(playbackSpeed) ? playbackSpeed : 1));
      const naturalMaxAdvanceMs = Math.round(elapsedWallMs * effectiveSpeed) + SKIP_DETECTION_THRESHOLD_MS;

      const maybeComplete = (fallbackType) => {
        if (
          enforceVideoLock &&
          videoId === this.lockedVideoId &&
          isRegularVideoCompleted(videoLengthMs, isLive, this.maxAllowedTimeMs)
        ) {
          this.unlockCurrentVideo();
          return makeDecision(DecisionType.COMPLETED);
        }
        return makeDecision(fallbackType);
      };

      // 1. Rewind or re-seeking within watched territory is always free
      if (
        videoTimeMs <= this.lastObservedTimeMs ||
        (this.lastObservedTimeMs < this.maxAllowedTimeMs &&
          videoTimeMs <= this.maxAllowedTimeMs + REPLAY_TOLERANCE_MS)
      ) {
        this.lastObservedTimeMs = videoTimeMs;
        this.lastObservedWallMs = nowWallMs;
        if (videoTimeMs > this.maxAllowedTimeMs) {
          this.maxAllowedTimeMs = videoTimeMs;
        }
        return maybeComplete(DecisionType.REWIND_OR_REPLAY);
      }

      // 2. Normal forward playback within speed budget
      const deltaFromLastMs = videoTimeMs - this.lastObservedTimeMs;
      if (deltaFromLastMs <= naturalMaxAdvanceMs) {
        this.lastObservedTimeMs = videoTimeMs;
        this.lastObservedWallMs = nowWallMs;
        if (videoTimeMs > this.maxAllowedTimeMs) {
          this.maxAllowedTimeMs = videoTimeMs;
        }
        if (videoId === this.lockedVideoId) {
          this.lockedResumeTimeMs = Math.max(this.lockedResumeTimeMs, this.maxAllowedTimeMs);
        }
        return maybeComplete(DecisionType.NORMAL);
      }

      // 3. Forward jump beyond watched territory
      const jumpBeyondWatchedMs = videoTimeMs - this.maxAllowedTimeMs;
      if (!enforceSkipQuota || isLive) {
        this.lastObservedTimeMs = videoTimeMs;
        this.lastObservedWallMs = nowWallMs;
        this.maxAllowedTimeMs = Math.max(this.maxAllowedTimeMs, videoTimeMs);
        return maybeComplete(DecisionType.NORMAL);
      }

      // 3a. Large seekbar scrub ahead (> 65s) -> always block & snap back
      if (jumpBeyondWatchedMs > MAX_DOUBLE_TAP_JUMP_MS) {
        this.lastSnapBackWallMs = nowWallMs;
        this.lastObservedTimeMs = this.maxAllowedTimeMs;
        this.lastObservedWallMs = nowWallMs;
        return makeDecision(DecisionType.BLOCK_SCRUB_AHEAD, this.maxAllowedTimeMs);
      }

      // 3b. Short forward skip -> check rolling quota
      const tokensNeeded = computeSkipTokensNeeded(jumpBeyondWatchedMs);
      const available = Math.max(0, clampedMax - this.skipTimestampsMs.length);
      if (clampedMax === 0 || tokensNeeded > available) {
        this.lastSnapBackWallMs = nowWallMs;
        this.lastObservedTimeMs = this.maxAllowedTimeMs;
        this.lastObservedWallMs = nowWallMs;
        return makeDecision(DecisionType.BLOCK_QUOTA_EXCEEDED, this.maxAllowedTimeMs);
      }

      for (let i = 0; i < tokensNeeded; i++) {
        this.skipTimestampsMs.push(nowWallMs);
      }
      this.lastObservedTimeMs = videoTimeMs;
      this.lastObservedWallMs = nowWallMs;
      this.maxAllowedTimeMs = Math.max(this.maxAllowedTimeMs, videoTimeMs);

      if (
        enforceVideoLock &&
        videoId === this.lockedVideoId &&
        isRegularVideoCompleted(videoLengthMs, isLive, this.maxAllowedTimeMs)
      ) {
        this.unlockCurrentVideo();
        return makeDecision(DecisionType.COMPLETED);
      }
      if (videoId === this.lockedVideoId) {
        this.lockedResumeTimeMs = Math.max(this.lockedResumeTimeMs, this.maxAllowedTimeMs);
      }
      return makeDecision(DecisionType.SKIP_ALLOWED);
    }
  }

  // ============================================================================
  // GhostHistory — pure helper for on-device private Ghost Mode history
  // ============================================================================

  const GHOST_HISTORY_STORAGE_KEY = "ytDeclutterGhostHistory";
  const GHOST_CHANNELS_STORAGE_KEY = "ytDeclutterGhostChannels";
  const GHOST_TIMER_STORAGE_KEY = "ytDeclutterGhostUntilMs";
  const CLASS_STATE_STORAGE_KEY = "ytDeclutterClassState";
  const CLASS_TIMER_STORAGE_KEY = "ytDeclutterClassUntilMs";
  const CLASS_STATE_LOCAL_KEY = "__yt_declutter_class_state_v2__";
  const MAX_GHOST_HISTORY = 100;

  function sanitizeGhostChannels(raw) {
    if (!Array.isArray(raw)) return [];
    const clean = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const handle = typeof item.handle === "string" ? item.handle.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim() : "";
      const key = (handle || name).toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      clean.push({ name: name || handle, handle });
    }
    return clean;
  }

  function upsertGhostChannel(existingList, channel) {
    const list = sanitizeGhostChannels(existingList);
    if (!channel) return list;
    const handle = typeof channel.handle === "string" ? channel.handle.trim() : "";
    const name = typeof channel.name === "string" ? channel.name.trim() : "";
    const key = (handle || name).toLowerCase();
    if (!key) return list;
    const filtered = list.filter((c) => (c.handle || c.name).toLowerCase() !== key);
    return [{ name: name || handle, handle }, ...filtered];
  }

  function removeGhostChannel(existingList, keyOrHandle) {
    const target = (keyOrHandle || "").trim().toLowerCase();
    if (!target) return sanitizeGhostChannels(existingList);
    return sanitizeGhostChannels(existingList).filter(
      (c) => c.handle.toLowerCase() !== target && c.name.toLowerCase() !== target
    );
  }

  function matchesGhostChannel(channels, channelName, channelHandle) {
    const list = sanitizeGhostChannels(channels);
    if (!list.length) return false;
    const n = (channelName || "").trim().toLowerCase();
    const h = (channelHandle || "").trim().toLowerCase();
    return list.some(
      (c) =>
        (h && c.handle && c.handle.toLowerCase() === h) ||
        (n && c.name && c.name.toLowerCase() === n)
    );
  }

  function sanitizeGhostHistory(raw) {
    if (!Array.isArray(raw)) return [];
    const clean = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== "object" || typeof item.videoId !== "string" || !item.videoId) {
        continue;
      }
      if (seen.has(item.videoId)) continue;
      seen.add(item.videoId);
      clean.push({
        videoId: item.videoId,
        title: typeof item.title === "string" ? item.title : "",
        channelName: typeof item.channelName === "string" ? item.channelName : "",
        positionMs: Math.max(0, Number(item.positionMs) || 0),
        durationMs: Math.max(0, Number(item.durationMs) || 0),
        watchedAtMs: Math.max(0, Number(item.watchedAtMs) || Date.now()),
      });
      if (clean.length >= MAX_GHOST_HISTORY) break;
    }
    return clean;
  }

  function upsertGhostHistoryEntry(existingList, entry, maxEntries = MAX_GHOST_HISTORY) {
    if (!entry || !entry.videoId) return sanitizeGhostHistory(existingList);
    const list = sanitizeGhostHistory(existingList);
    const idx = list.findIndex((item) => item.videoId === entry.videoId);
    const prev = idx >= 0 ? list[idx] : null;
    if (idx >= 0) list.splice(idx, 1);

    const nextEntry = {
      videoId: entry.videoId,
      title: entry.title && entry.title.trim() ? entry.title.trim() : (prev && prev.title) || "",
      channelName:
        entry.channelName && entry.channelName.trim()
          ? entry.channelName.trim()
          : (prev && prev.channelName) || "",
      positionMs: Math.max(0, Number(entry.positionMs) || 0),
      durationMs:
        Number(entry.durationMs) > 0
          ? Number(entry.durationMs)
          : (prev && prev.durationMs) || 0,
      watchedAtMs: Number(entry.watchedAtMs) || Date.now(),
    };

    list.unshift(nextEntry);
    return list.slice(0, maxEntries);
  }

  function formatDurationShort(ms) {
    const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const hrs = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
  }

  function extractVideoIdFromUrl(urlString) {
    if (!urlString || typeof urlString !== "string") return null;
    try {
      const url = new URL(urlString, "https://www.youtube.com");
      if (url.pathname === "/watch") {
        const v = url.searchParams.get("v");
        return v && /^[A-Za-z0-9_-]{6,20}$/.test(v) ? v : null;
      }
      const shortsMatch = url.pathname.match(/^\/shorts\/([A-Za-z0-9_-]{6,20})/);
      if (shortsMatch) return shortsMatch[1];
      const liveMatch = url.pathname.match(/^\/live\/([A-Za-z0-9_-]{6,20})/);
      if (liveMatch) return liveMatch[1];
      return null;
    } catch {
      return null;
    }
  }

  function extractPlaylistIdFromUrl(urlString) {
    if (!urlString || typeof urlString !== "string") return null;
    try {
      const url = new URL(urlString, "https://www.youtube.com");
      const list = url.searchParams.get("list");
      return list && /^[A-Za-z0-9_-]{2,64}$/.test(list) ? list : null;
    } catch {
      return null;
    }
  }

  const api = {
    DecisionType,
    ClassModeEngine,
    GHOST_HISTORY_STORAGE_KEY,
    GHOST_CHANNELS_STORAGE_KEY,
    GHOST_TIMER_STORAGE_KEY,
    CLASS_STATE_STORAGE_KEY,
    CLASS_TIMER_STORAGE_KEY,
    CLASS_STATE_LOCAL_KEY,
    MAX_GHOST_HISTORY,
    clampMaxSkips,
    clampWindowMinutes,
    windowMinutesToMs,
    parseSpeedCap,
    clampPlaybackSpeed,
    exceedsMaxSpeed,
    formatSpeed,
    computeSkipTokensNeeded,
    formatCountdown,
    isRegularVideoCompleted,
    sanitizeGhostHistory,
    upsertGhostHistoryEntry,
    sanitizeGhostChannels,
    upsertGhostChannel,
    removeGhostChannel,
    matchesGhostChannel,
    formatDurationShort,
    extractVideoIdFromUrl,
    extractPlaylistIdFromUrl,
  };

  root.YTDeclutter = Object.assign(root.YTDeclutter || {}, { modes: api });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
