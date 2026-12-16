(function initSettings(root) {
  "use strict";

  const STORAGE_KEY = "ytDeclutterSettings";
  const LOCAL_CACHE_KEY = "__yt_declutter_settings_cache_v2__";
  const SCHEMA_VERSION = 2;

  const CHOICES = Object.freeze({
    fontFace: Object.freeze(["youtube", "sans", "mono"]),
    labelCase: Object.freeze(["default", "lower"]),
    sidebarMode: Object.freeze(["youtube", "rail", "hidden"]),
    sidebarActiveStyle: Object.freeze(["dot", "bar", "bright", "pill"]),
    channelBanner: Object.freeze(["full", "slim", "off"]),
    ghostTimer: Object.freeze(["off", "15", "30", "60"]),
    classModeTimer: Object.freeze(["off", "25", "45", "60"]),
    classModeMaxSpeed: Object.freeze(["unlimited", "1", "1.25", "1.5"]),
    classModeMaxSkips: Object.freeze(["0", "2", "3", "5", "10"]),
    classModeSkipWindow: Object.freeze(["5", "10", "15", "30"]),
  });

  const DEFAULT_SETTINGS = Object.freeze({
    v: SCHEMA_VERSION,
    enabled: true,

    // Look (inspired by x-minimal)
    minimalTheme: false,
    fontFace: "youtube",
    labelCase: "default",

    // Top bar
    hideTopBar: false,
    searchInSidebar: false,
    minimalSearchBar: false,
    compactTopBar: false,
    hideVoiceSearch: true,
    hideCreateButton: true,
    hideNotifications: true,
    hideCountryCode: true,
    hideYouTubeLogo: false,
    hideProfileAvatar: false,
    hideTopFilterChips: false,

    // Sidebar
    sidebarMode: "youtube",
    sidebarActiveStyle: "dot",
    hideSidebarIcons: false,
    hideSidebarBorders: false,
    centerSidebarText: false,
    compactSidebar: false,
    hideMiniSidebar: false,
    hideSidebarShorts: true,
    hideSidebarExplore: true,
    hideSidebarMoreFromYT: true,
    hideSidebarFooterAndUtility: true,
    hideSidebarSubscriptions: false,
    hideSidebarYouSection: false,

    // Watch (video) page
    watchFocusMode: false,
    minimalWatchActions: false,
    hideWatchRecommendations: false,
    hideWatchComments: false,
    hideWatchDescription: false,
    hideWatchActions: false,
    hideWatchEndCards: false,
    hideWatchLiveChat: false,
    hideWatchCounts: false,
    hideWatchPromos: true,

    // Channel page
    channelBanner: "full",
    minimalChannelHeader: false,
    channelDefaultVideos: false,
    hideChannelTrailer: false,
    hideChannelShorts: false,
    hideChannelExtraTabs: false,
    hideChannelCounts: false,

    // Ghost mode (adapted from morphytpatch GhostPlayPatch)
    ghostMode: false,
    ghostTimer: "off",
    ghostAutoShorts: false,
    ghostAutoSearch: false,
    ghostLocalHistory: true,
    ghostPlayerButton: true,
    ghostMenuAction: true,
    ghostIndicator: true,

    // Class mode (adapted from morphytpatch ClassModePatch)
    classMode: false,
    classModeTimer: "off",
    classModeLockVideo: true,
    classModePlaylistLock: true,
    classModeFullscreenOnly: false,
    classModePlayerButton: true,
    classModeMaxSpeed: "1.5",
    classModeDisableHold2x: true,
    classModeSkipQuota: true,
    classModeMaxSkips: "3",
    classModeSkipWindow: "10",
    classModeHideDistractions: true,
    classModeAutoMute: false,
    classModeAutoCaptions: false,
  });

  const SETTING_ATTRIBUTE_MAP = Object.freeze({
    enabled: "data-ytd-enabled",

    minimalTheme: "data-ytd-minimal-theme",
    fontFace: "data-ytd-font-face",
    labelCase: "data-ytd-label-case",

    hideTopBar: "data-ytd-hide-top-bar",
    searchInSidebar: "data-ytd-search-in-sidebar",
    minimalSearchBar: "data-ytd-minimal-search-bar",
    compactTopBar: "data-ytd-compact-top-bar",
    hideVoiceSearch: "data-ytd-hide-voice-search",
    hideCreateButton: "data-ytd-hide-create",
    hideNotifications: "data-ytd-hide-notifications",
    hideCountryCode: "data-ytd-hide-country-code",
    hideYouTubeLogo: "data-ytd-hide-youtube-logo",
    hideProfileAvatar: "data-ytd-hide-profile-avatar",
    hideTopFilterChips: "data-ytd-hide-top-chips",

    sidebarMode: "data-ytd-sidebar-mode",
    sidebarActiveStyle: "data-ytd-sidebar-active",
    hideSidebarIcons: "data-ytd-hide-sidebar-icons",
    hideSidebarBorders: "data-ytd-hide-sidebar-borders",
    centerSidebarText: "data-ytd-center-sidebar-text",
    compactSidebar: "data-ytd-compact-sidebar",
    hideMiniSidebar: "data-ytd-hide-mini-sidebar",
    hideSidebarShorts: "data-ytd-hide-sidebar-shorts",
    hideSidebarExplore: "data-ytd-hide-sidebar-explore",
    hideSidebarMoreFromYT: "data-ytd-hide-sidebar-more",
    hideSidebarFooterAndUtility: "data-ytd-hide-sidebar-footer",
    hideSidebarSubscriptions: "data-ytd-hide-sidebar-subscriptions",
    hideSidebarYouSection: "data-ytd-hide-sidebar-you",

    watchFocusMode: "data-ytd-watch-focus",
    minimalWatchActions: "data-ytd-minimal-watch-actions",
    hideWatchRecommendations: "data-ytd-hide-watch-recs",
    hideWatchComments: "data-ytd-hide-watch-comments",
    hideWatchDescription: "data-ytd-hide-watch-description",
    hideWatchActions: "data-ytd-hide-watch-actions",
    hideWatchEndCards: "data-ytd-hide-watch-end-cards",
    hideWatchLiveChat: "data-ytd-hide-watch-live-chat",
    hideWatchCounts: "data-ytd-hide-watch-counts",
    hideWatchPromos: "data-ytd-hide-watch-promos",

    channelBanner: "data-ytd-channel-banner",
    minimalChannelHeader: "data-ytd-minimal-channel-header",
    channelDefaultVideos: "data-ytd-channel-default-videos",
    hideChannelTrailer: "data-ytd-hide-channel-trailer",
    hideChannelShorts: "data-ytd-hide-channel-shorts",
    hideChannelExtraTabs: "data-ytd-hide-channel-extra-tabs",
    hideChannelCounts: "data-ytd-hide-channel-counts",

    ghostMode: "data-ytd-ghost-mode",
    ghostTimer: "data-ytd-ghost-timer",
    ghostAutoShorts: "data-ytd-ghost-auto-shorts",
    ghostAutoSearch: "data-ytd-ghost-auto-search",
    ghostLocalHistory: "data-ytd-ghost-local-history",
    ghostPlayerButton: "data-ytd-ghost-player-btn",
    ghostMenuAction: "data-ytd-ghost-menu-action",
    ghostIndicator: "data-ytd-ghost-indicator",

    classMode: "data-ytd-class-mode",
    classModeTimer: "data-ytd-class-timer",
    classModeLockVideo: "data-ytd-class-lock-video",
    classModePlaylistLock: "data-ytd-class-playlist-lock",
    classModeFullscreenOnly: "data-ytd-class-fullscreen-only",
    classModePlayerButton: "data-ytd-class-player-btn",
    classModeMaxSpeed: "data-ytd-class-max-speed",
    classModeDisableHold2x: "data-ytd-class-disable-hold-2x",
    classModeSkipQuota: "data-ytd-class-skip-quota",
    classModeMaxSkips: "data-ytd-class-max-skips",
    classModeSkipWindow: "data-ytd-class-skip-window",
    classModeHideDistractions: "data-ytd-class-hide-distractions",
    classModeAutoMute: "data-ytd-class-auto-mute",
    classModeAutoCaptions: "data-ytd-class-auto-captions",
  });

  const ONOFF = Object.freeze(["on", "off"]);

  // Single source of truth for both the in-page ⌘K tune palette and the extension popup.
  const TUNE_SCHEMA = Object.freeze([
    // Look
    {
      section: "look",
      key: "minimalTheme",
      label: "minimal palette",
      options: ONOFF,
      note: "warm monochrome surfaces, hairlines and thin scrollbars",
    },
    {
      section: "look",
      key: "fontFace",
      label: "font",
      options: CHOICES.fontFace,
      show: { youtube: "yt default", sans: "sans", mono: "mono" },
      note: "youtube’s own font, your system’s sans, or mono",
    },
    {
      section: "look",
      key: "labelCase",
      label: "labels",
      options: CHOICES.labelCase,
      show: { default: "as yt writes", lower: "lowercase" },
      note: "menus, tabs and buttons only; video titles never change",
    },

    // Top bar
    {
      section: "top bar",
      key: "hideTopBar",
      label: "hide top bar",
      options: ONOFF,
      note: "remove the entire top header (pairs well with search in sidebar)",
    },
    {
      section: "top bar",
      key: "searchInSidebar",
      label: "search in sidebar",
      options: ONOFF,
      note: "move search into the sidebar and hide top bar search",
    },
    {
      section: "top bar",
      key: "minimalSearchBar",
      label: "minimal search bar",
      options: ONOFF,
      note: "flat borderless search input without search button chrome",
    },
    {
      section: "top bar",
      key: "compactTopBar",
      label: "compact top bar",
      options: ONOFF,
      note: "slimmer 42px borderless header",
    },
    {
      section: "top bar",
      key: "hideVoiceSearch",
      label: "hide voice search",
      options: ONOFF,
      note: "remove microphone button beside search",
    },
    {
      section: "top bar",
      key: "hideCreateButton",
      label: "hide create button",
      options: ONOFF,
      note: "remove upload / create shortcut",
    },
    {
      section: "top bar",
      key: "hideNotifications",
      label: "hide notifications",
      options: ONOFF,
      note: "remove notification bell and badge",
    },
    {
      section: "top bar",
      key: "hideCountryCode",
      label: "hide country code",
      options: ONOFF,
      note: "remove region tag beside logo",
    },
    {
      section: "top bar",
      key: "hideYouTubeLogo",
      label: "hide youtube logo",
      options: ONOFF,
      note: "remove youtube icon from top bar",
    },
    {
      section: "top bar",
      key: "hideProfileAvatar",
      label: "hide profile avatar",
      options: ONOFF,
      note: "remove account icon from top right",
    },
    {
      section: "top bar",
      key: "hideTopFilterChips",
      label: "hide category chips",
      options: ONOFF,
      note: "remove topic filter pills on home",
    },

    // Sidebar
    {
      section: "sidebar",
      key: "sidebarMode",
      label: "sidebar mode",
      options: CHOICES.sidebarMode,
      show: { youtube: "youtube", rail: "word rail", hidden: "hidden" },
      note: "youtube’s sidebar, a minimal rail of words, or completely hidden",
    },
    {
      section: "sidebar",
      key: "sidebarActiveStyle",
      label: "active page highlight",
      options: CHOICES.sidebarActiveStyle,
      show: { dot: "dot", bar: "bar", bright: "bright", pill: "pill" },
      note: "how the active sidebar page stands out without a bulky pill",
    },
    {
      section: "sidebar",
      key: "hideSidebarIcons",
      label: "hide sidebar icons",
      options: ONOFF,
      note: "text-only sidebar without icons or channel avatars",
    },
    {
      section: "sidebar",
      key: "hideSidebarBorders",
      label: "hide sidebar borders",
      options: ONOFF,
      note: "remove section dividers and border lines",
    },
    {
      section: "sidebar",
      key: "centerSidebarText",
      label: "center sidebar text",
      options: ONOFF,
      note: "align sidebar items and headings to center",
    },
    {
      section: "sidebar",
      key: "compactSidebar",
      label: "compact sidebar",
      options: ONOFF,
      note: "tighter vertical spacing between items",
    },
    {
      section: "sidebar",
      key: "hideMiniSidebar",
      label: "hide mini rail",
      options: ONOFF,
      note: "remove collapsed icon strip while keeping the menu button",
    },
    {
      section: "sidebar",
      key: "hideSidebarShorts",
      label: "hide shorts",
      options: ONOFF,
      note: "remove shorts from full and mini sidebar",
    },
    {
      section: "sidebar",
      key: "hideSidebarExplore",
      label: "hide explore",
      options: ONOFF,
      note: "remove trending, gaming, news, podcasts",
    },
    {
      section: "sidebar",
      key: "hideSidebarMoreFromYT",
      label: "hide more from youtube",
      options: ONOFF,
      note: "remove premium, studio, music, kids",
    },
    {
      section: "sidebar",
      key: "hideSidebarFooterAndUtility",
      label: "hide footer & utility",
      options: ONOFF,
      note: "remove settings, help, about and legal text",
    },
    {
      section: "sidebar",
      key: "hideSidebarSubscriptions",
      label: "hide subscriptions list",
      options: ONOFF,
      note: "remove channel list in sidebar",
    },
    {
      section: "sidebar",
      key: "hideSidebarYouSection",
      label: "hide “you” section",
      options: ONOFF,
      note: "remove history, playlists, watch later",
    },

    // Watch (video) page
    {
      section: "watch",
      key: "watchFocusMode",
      label: "focus mode",
      options: ONOFF,
      note: "centered single video column (hides recommendations, comments & end cards)",
    },
    {
      section: "watch",
      key: "minimalWatchActions",
      label: "minimal actions & description",
      options: ONOFF,
      note: "flat borderless buttons, hairline description, hide clip/thanks/download/ask",
    },
    {
      section: "watch",
      key: "hideWatchRecommendations",
      label: "hide recommendations",
      options: ONOFF,
      note: "remove up next sidebar and center the video",
    },
    {
      section: "watch",
      key: "hideWatchComments",
      label: "hide comments",
      options: ONOFF,
      note: "remove the comments section under the video",
    },
    {
      section: "watch",
      key: "hideWatchDescription",
      label: "hide description",
      options: ONOFF,
      note: "remove the description box under the channel bar",
    },
    {
      section: "watch",
      key: "hideWatchActions",
      label: "hide action buttons",
      options: ONOFF,
      note: "remove like, share, download, and more buttons",
    },
    {
      section: "watch",
      key: "hideWatchEndCards",
      label: "hide end cards",
      options: ONOFF,
      note: "remove video cards and overlays at the end of playback",
    },
    {
      section: "watch",
      key: "hideWatchLiveChat",
      label: "hide live chat",
      options: ONOFF,
      note: "remove live chat and stream chat replay",
    },
    {
      section: "watch",
      key: "hideWatchCounts",
      label: "hide counts",
      options: ONOFF,
      note: "hide view, like, subscriber, and comment numbers",
    },
    {
      section: "watch",
      key: "hideWatchPromos",
      label: "hide merch & promos",
      options: ONOFF,
      note: "remove merch shelves, product tags, and in-player teasers",
    },

    // Channel page
    {
      section: "channel",
      key: "channelBanner",
      label: "channel banner",
      options: CHOICES.channelBanner,
      show: { full: "full", slim: "slim", off: "off" },
      note: "banner across the top of a channel: full, slim crop, or hidden",
    },
    {
      section: "channel",
      key: "minimalChannelHeader",
      label: "minimal channel header",
      options: ONOFF,
      note: "smaller avatar, tighter spacing, hairline tabs, hide join button",
    },
    {
      section: "channel",
      key: "channelDefaultVideos",
      label: "open on videos tab",
      options: ONOFF,
      note: "land straight on videos when opening a channel (home still clickable)",
    },
    {
      section: "channel",
      key: "hideChannelTrailer",
      label: "hide channel trailer",
      options: ONOFF,
      note: "hide and pause auto-playing featured trailers on channel home",
    },
    {
      section: "channel",
      key: "hideChannelShorts",
      label: "hide channel shorts",
      options: ONOFF,
      note: "remove shorts tab and shorts shelves on channel pages",
    },
    {
      section: "channel",
      key: "hideChannelExtraTabs",
      label: "hide extra tabs",
      options: ONOFF,
      note: "remove store, posts, podcasts, releases, courses & merch shelves",
    },
    {
      section: "channel",
      key: "hideChannelCounts",
      label: "hide channel counts",
      options: ONOFF,
      note: "hide subscriber and video counts in channel header",
    },

    // Ghost mode
    {
      section: "ghost",
      key: "ghostMode",
      label: "ghost mode",
      options: ONOFF,
      note: "block watch-history pings while keeping your account intact (alt+shift+g)",
    },
    {
      section: "ghost",
      key: "ghostTimer",
      label: "timed session",
      options: CHOICES.ghostTimer,
      show: { off: "off", "15": "15m", "30": "30m", "60": "60m" },
      note: "auto-disable ghost mode after a timer expires",
    },
    {
      section: "ghost",
      key: "ghostAutoShorts",
      label: "auto-ghost shorts",
      options: ONOFF,
      note: "automatically protect watch history when viewing shorts",
    },
    {
      section: "ghost",
      key: "ghostAutoSearch",
      label: "auto-ghost from search",
      options: ONOFF,
      note: "protect videos opened directly from search results",
    },
    {
      section: "ghost",
      key: "ghostLocalHistory",
      label: "local ghost history",
      options: ONOFF,
      note: "keep private on-device resume history for ghost videos",
    },
    {
      section: "ghost",
      key: "ghostPlayerButton",
      label: "player ghost button",
      options: ONOFF,
      note: "add a quick ghost toggle button inside the video player bar",
    },
    {
      section: "ghost",
      key: "ghostMenuAction",
      label: "video menu action",
      options: ONOFF,
      note: "add “play in ghost mode” to video 3-dot menus",
    },
    {
      section: "ghost",
      key: "ghostIndicator",
      label: "mode status badge",
      options: ONOFF,
      note: "show a quiet corner pill when ghost or class mode is active",
    },

    // Class mode
    {
      section: "class",
      key: "classMode",
      label: "class mode",
      options: ONOFF,
      note: "study focus mode: lock video until finished (alt+shift+c)",
    },
    {
      section: "class",
      key: "classModeTimer",
      label: "study session timer",
      options: CHOICES.classModeTimer,
      show: { off: "off", "25": "25m", "45": "45m", "60": "60m" },
      note: "auto-turn off class mode after a focused pomodoro block",
    },
    {
      section: "class",
      key: "classModeLockVideo",
      label: "lock until finished",
      options: ONOFF,
      note: "block switching videos until the current video completes",
    },
    {
      section: "class",
      key: "classModePlaylistLock",
      label: "playlist / course lock",
      options: ONOFF,
      note: "allow moving to the next lecture in the same playlist once finished",
    },
    {
      section: "class",
      key: "classModeFullscreenOnly",
      label: "fullscreen focus lock",
      options: ONOFF,
      note: "lock the video player to fullscreen focus until finished",
    },
    {
      section: "class",
      key: "classModePlayerButton",
      label: "player & menu buttons",
      options: ONOFF,
      note: "add single-video class mode button to player bar & video 3-dot menus",
    },
    {
      section: "class",
      key: "classModeMaxSpeed",
      label: "max playback speed",
      options: CHOICES.classModeMaxSpeed,
      show: { unlimited: "off", "1": "1x", "1.25": "1.25x", "1.5": "1.5x" },
      note: "cap video speed while class mode is active",
    },
    {
      section: "class",
      key: "classModeDisableHold2x",
      label: "disable hold-for-2x",
      options: ONOFF,
      note: "block press-and-hold 2x fast-forward gesture in class mode",
    },
    {
      section: "class",
      key: "classModeSkipQuota",
      label: "limit forward skips",
      options: ONOFF,
      note: "rolling forward-skip quota and scrub-ahead lock (rewind stays free)",
    },
    {
      section: "class",
      key: "classModeMaxSkips",
      label: "max skips per window",
      options: CHOICES.classModeMaxSkips,
      note: "allowed forward skips before cooldown kicks in",
    },
    {
      section: "class",
      key: "classModeSkipWindow",
      label: "skip window",
      options: CHOICES.classModeSkipWindow,
      show: { "5": "5m", "10": "10m", "15": "15m", "30": "30m" },
      note: "minutes before used forward-skip tokens reset",
    },
    {
      section: "class",
      key: "classModeHideDistractions",
      label: "hide distractions",
      options: ONOFF,
      note: "hide shorts, recommendations, comments, end cards & autoplay",
    },
    {
      section: "class",
      key: "classModeAutoMute",
      label: "auto-mute on start",
      options: ONOFF,
      note: "mute video automatically when playback starts in class mode",
    },
    {
      section: "class",
      key: "classModeAutoCaptions",
      label: "auto-enable captions",
      options: ONOFF,
      note: "turn on captions automatically when starting a video",
    },

    // General
    {
      section: "general",
      key: "enabled",
      label: "yt declutter",
      options: ONOFF,
      note: "off restores stock youtube at once (also alt+shift+r)",
    },
  ]);

  function sanitizeSettings(raw) {
    const clean = { ...DEFAULT_SETTINGS };
    if (!raw || typeof raw !== "object") {
      return clean;
    }

    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key === "v") continue;
      const expectedType = typeof DEFAULT_SETTINGS[key];
      const val = raw[key];
      if (typeof val === expectedType) {
        if (key in CHOICES) {
          if (CHOICES[key].includes(val)) {
            clean[key] = val;
          }
        } else {
          clean[key] = val;
        }
      }
    }

    // One-time migration from v1 boolean settings
    const rawVersion = typeof raw.v === "number" ? raw.v : 1;
    if (rawVersion < 2) {
      if (raw.sidebarMode === undefined && raw.hideEntireSidebar === true) {
        clean.sidebarMode = "hidden";
      }
      if (raw.sidebarActiveStyle === undefined && typeof raw.hideSidebarActivePill === "boolean") {
        clean.sidebarActiveStyle = raw.hideSidebarActivePill ? "dot" : "pill";
      }
    }

    clean.v = SCHEMA_VERSION;
    return clean;
  }

  function loadSettings() {
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.sync) {
        resolve({ ...DEFAULT_SETTINGS });
        return;
      }
      chrome.storage.sync.get(STORAGE_KEY, (result) => {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve({ ...DEFAULT_SETTINGS });
          return;
        }
        resolve(sanitizeSettings(result && result[STORAGE_KEY]));
      });
    });
  }

  function saveSettings(partialOrFull) {
    const next = sanitizeSettings(partialOrFull);
    return new Promise((resolve) => {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.sync) {
        resolve(next);
        return;
      }
      chrome.storage.sync.set({ [STORAGE_KEY]: next }, () => {
        resolve(next);
      });
    });
  }

  function readCachedSettings() {
    try {
      const raw = globalThis.localStorage && globalThis.localStorage.getItem(LOCAL_CACHE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return sanitizeSettings(JSON.parse(raw));
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function writeCachedSettings(settings) {
    try {
      if (globalThis.localStorage) {
        globalThis.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(sanitizeSettings(settings)));
      }
    } catch {
      // Ignore storage quota or restricted context errors
    }
  }

  const api = {
    STORAGE_KEY,
    LOCAL_CACHE_KEY,
    SCHEMA_VERSION,
    CHOICES,
    DEFAULT_SETTINGS,
    SETTING_ATTRIBUTE_MAP,
    TUNE_SCHEMA,
    sanitizeSettings,
    loadSettings,
    saveSettings,
    readCachedSettings,
    writeCachedSettings,
  };

  root.YTDeclutter = Object.assign(root.YTDeclutter || {}, { settings: api });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
