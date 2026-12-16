import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const settings = require("../src/shared/settings.js");
const modes = require("../src/shared/modes.js");
const classifier = require("../src/content/classifier.js");
const ui = require("../src/content/ui.js");
const background = require("../src/background/background.js");

function makeElement({ tagName = "div", attrs = {}, textContent = "", children = [] } = {}) {
  const attrMap = new Map(Object.entries(attrs));

  const el = {
    tagName: tagName.toUpperCase(),
    textContent,
    children,
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    setAttribute(name, value) {
      attrMap.set(name, String(value));
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    removeAttribute(name) {
      attrMap.delete(name);
    },
    querySelectorAll(selector) {
      const results = [];
      const parts = selector.split(",").map((s) => s.trim());
      const visit = (node) => {
        for (const child of node.children || []) {
          if (parts.some((p) => matchesSimpleSelector(child, p))) {
            results.push(child);
          }
          visit(child);
        }
      };
      visit(this);
      return results;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
  };

  return el;
}

function matchesSimpleSelector(node, selector) {
  // Handle simple selectors used by classifier.js
  if (selector === "a[href]") {
    return node.tagName === "A" && node.hasAttribute("href");
  }
  if (selector === "a#endpoint") {
    return node.tagName === "A" && node.getAttribute("id") === "endpoint";
  }
  if (selector === "a") {
    return node.tagName === "A";
  }
  if (selector === "button") {
    return node.tagName === "BUTTON";
  }
  if (selector === 'a[href*="accounts.google.com"]') {
    const href = node.getAttribute("href") || "";
    return node.tagName === "A" && href.includes("accounts.google.com");
  }
  if (selector === "#avatar-btn") {
    return node.getAttribute("id") === "avatar-btn";
  }
  if (selector === "img#img") {
    return node.tagName === "IMG" && node.getAttribute("id") === "img";
  }
  if (selector === "#guide-section-title") {
    return node.getAttribute("id") === "guide-section-title";
  }
  if (selector === "yt-formatted-string.title" || selector === ".title" || selector === "yt-formatted-string") {
    const cls = (node.getAttribute("class") || "").split(/\s+/);
    if (selector === "yt-formatted-string.title") {
      return node.tagName === "YT-FORMATTED-STRING" && cls.includes("title");
    }
    if (selector === ".title") {
      return cls.includes("title");
    }
    return node.tagName === "YT-FORMATTED-STRING";
  }
  if (selector === "#header-entry #endpoint .title" || selector === "#header-entry yt-formatted-string") {
    return false;
  }
  return false;
}

test("sanitizeSettings returns defaults, validates choices, and migrates v1 settings", () => {
  const sanitized = settings.sanitizeSettings({
    v: 2,
    enabled: false,
    hideVoiceSearch: "not-a-bool",
    unknownKey: true,
    sidebarMode: "rail",
    fontFace: "invalid-font",
    sidebarActiveStyle: "bar",
  });

  assert.equal(sanitized.enabled, false);
  assert.equal(sanitized.hideVoiceSearch, settings.DEFAULT_SETTINGS.hideVoiceSearch);
  assert.equal(sanitized.sidebarMode, "rail");
  assert.equal(sanitized.fontFace, settings.DEFAULT_SETTINGS.fontFace);
  assert.equal(sanitized.sidebarActiveStyle, "bar");
  assert.equal("unknownKey" in sanitized, false);

  // v1 migration
  const migrated = settings.sanitizeSettings({
    hideEntireSidebar: true,
    hideSidebarActivePill: true,
  });
  assert.equal(migrated.v, 2);
  assert.equal(migrated.sidebarMode, "hidden");
  assert.equal(migrated.sidebarActiveStyle, "dot");

  const migratedPill = settings.sanitizeSettings({
    hideSidebarActivePill: false,
  });
  assert.equal(migratedPill.sidebarActiveStyle, "pill");
});

test("SETTING_ATTRIBUTE_MAP and TUNE_SCHEMA cover every user setting key", () => {
  const settingKeys = Object.keys(settings.DEFAULT_SETTINGS)
    .filter((k) => k !== "v")
    .sort();
  assert.deepEqual(Object.keys(settings.SETTING_ATTRIBUTE_MAP).sort(), settingKeys);
  assert.deepEqual(settings.TUNE_SCHEMA.map((item) => item.key).sort(), settingKeys);
});

test("matchCurrentNavPath matches YouTube routes for the word rail", () => {
  assert.equal(ui.matchCurrentNavPath("/", ""), "/");
  assert.equal(ui.matchCurrentNavPath("/feed/subscriptions", ""), "/feed/subscriptions");
  assert.equal(ui.matchCurrentNavPath("/feed/history", ""), "/feed/history");
  assert.equal(ui.matchCurrentNavPath("/playlist", "?list=WL"), "/playlist?list=WL");
  assert.equal(ui.matchCurrentNavPath("/playlist", "?list=LL"), "/playlist?list=LL");
  assert.equal(ui.matchCurrentNavPath("/watch", "?v=dQw4w9WgXcQ"), null);
});

test("parseSuggestionsPayload parses YouTube channels, entities, JSONP, and plain JSON", () => {
  const mrbeastJsonp =
    'window.google.ac.h(["mrbeast",[["mrbeast",0,[512,790,47],{"zae":"/g/11ffmnm29k","zaf":"@MrBeast","zai":"https://yt3.googleusercontent.com/avatar","zao":"MrBeast","zav":"UCX6OQ3DkcsbYNE6H8uQQuVA"}],["mrbeast gaming",0,[512,433]],["mrbeast gaming",0,[512]]],{"k":1}])';
  const mrbeastParsed = background.parseSuggestionsPayload(mrbeastJsonp);
  assert.equal(mrbeastParsed.length, 2);
  assert.deepEqual(mrbeastParsed[0].channel, {
    name: "MrBeast",
    handle: "@MrBeast",
    channelId: "UCX6OQ3DkcsbYNE6H8uQQuVA",
    href: "/@MrBeast",
    avatar: "https://yt3.googleusercontent.com/avatar",
  });
  assert.equal(mrbeastParsed[1].text, "mrbeast gaming");
  assert.equal(mrbeastParsed[1].channel, undefined);

  const entityJsonp =
    'window.google.ac.h(["taylor swift",[["taylor swift",0,[512,47],{"zaf":"American singer-songwriter","zai":"https://img.example/ts","zao":"Taylor Swift"}]],{"k":1}])';
  const entityParsed = background.parseSuggestionsPayload(entityJsonp);
  assert.deepEqual(entityParsed[0].entity, {
    title: "Taylor Swift",
    subtitle: "American singer-songwriter",
    thumbnail: "https://img.example/ts",
  });

  const plainJson = '["lofi",["lofi beats","lofi hip hop"]]';
  assert.deepEqual(
    background.parseSuggestionsPayload(plainJson).map((s) => s.text),
    ["lofi beats", "lofi hip hop"]
  );

  assert.deepEqual(background.parseSuggestionsPayload("<html>Error 400</html>"), []);
  assert.deepEqual(background.parseSuggestionsPayload(""), []);
});

test("isShortsEntry detects Shorts by href, title, or label", () => {
  const byHref = makeElement({
    tagName: "ytd-guide-entry-renderer",
    children: [makeElement({ tagName: "a", attrs: { id: "endpoint", href: "/shorts" } })],
  });
  const byTitleOnly = makeElement({
    tagName: "ytd-mini-guide-entry-renderer",
    children: [makeElement({ tagName: "a", attrs: { id: "endpoint", title: "Shorts" } })],
  });
  const byText = makeElement({
    tagName: "ytd-guide-entry-renderer",
    children: [
      makeElement({
        tagName: "yt-formatted-string",
        attrs: { class: "title" },
        textContent: "  Shorts ",
      }),
    ],
  });
  const homeEntry = makeElement({
    tagName: "ytd-guide-entry-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { id: "endpoint", href: "/", title: "Home" } }),
      makeElement({ tagName: "yt-formatted-string", attrs: { class: "title" }, textContent: "Home" }),
    ],
  });

  assert.equal(classifier.isShortsEntry(byHref), true);
  assert.equal(classifier.isShortsEntry(byTitleOnly), true);
  assert.equal(classifier.isShortsEntry(byText), true);
  assert.equal(classifier.isShortsEntry(homeEntry), false);
});

test("classifyGuideSection classifies Explore, More from YT, Utility, Subscriptions, You, and preserves Primary", () => {
  const primarySection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/" } }),
      makeElement({ tagName: "a", attrs: { href: "/shorts" } }),
      makeElement({ tagName: "a", attrs: { href: "/feed/subscriptions" } }),
    ],
  });

  const exploreSection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "h3", attrs: { id: "guide-section-title" }, textContent: "Explore" }),
      makeElement({ tagName: "a", attrs: { href: "/feed/trending" } }),
      makeElement({ tagName: "a", attrs: { href: "/gaming" } }),
    ],
  });

  const exploreLocalized = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "h3", attrs: { id: "guide-section-title" }, textContent: "Explorar" }),
      makeElement({ tagName: "a", attrs: { href: "/podcasts" } }),
    ],
  });

  const moreSection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "https://studio.youtube.com/" } }),
      makeElement({ tagName: "a", attrs: { href: "https://music.youtube.com/" } }),
    ],
  });

  const utilitySection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/account" } }),
      makeElement({ tagName: "a", attrs: { href: "/reporthistory" } }),
    ],
  });

  const subscriptionsSection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/feed/subscriptions" } }),
      makeElement({ tagName: "a", attrs: { href: "/@veritasium" } }),
    ],
  });

  const youSection = makeElement({
    tagName: "ytd-guide-collapsible-section-entry-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/feed/you" } }),
      makeElement({ tagName: "a", attrs: { href: "/feed/history" } }),
      makeElement({ tagName: "a", attrs: { href: "https://studio.youtube.com/channel/UCabc123/videos" } }),
      makeElement({ tagName: "a", attrs: { href: "/feed/storefront?bp=ogUCKAI%3D" } }),
    ],
  });

  const standaloneYouSection = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/feed/history" } }),
      makeElement({ tagName: "a", attrs: { href: "/feed/playlists" } }),
      makeElement({ tagName: "a", attrs: { href: "https://studio.youtube.com/channel/UCabc123/videos" } }),
      makeElement({ tagName: "a", attrs: { href: "/playlist?list=WL" } }),
    ],
  });

  const subscriptionsWithTopicChannel = makeElement({
    tagName: "ytd-guide-section-renderer",
    children: [
      makeElement({ tagName: "a", attrs: { href: "/feed/subscriptions" } }),
      makeElement({ tagName: "a", attrs: { href: "/@veritasium" } }),
      makeElement({ tagName: "a", attrs: { href: "/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ" } }),
    ],
  });

  assert.equal(classifier.classifyGuideSection(primarySection), null);
  assert.equal(classifier.classifyGuideSection(exploreSection), "sidebar-explore");
  assert.equal(classifier.classifyGuideSection(exploreLocalized), "sidebar-explore");
  assert.equal(classifier.classifyGuideSection(moreSection), "sidebar-more");
  assert.equal(classifier.classifyGuideSection(utilitySection), "sidebar-utility");
  assert.equal(classifier.classifyGuideSection(subscriptionsSection), "sidebar-subscriptions");
  assert.equal(classifier.classifyGuideSection(subscriptionsWithTopicChannel), "sidebar-subscriptions");
  assert.equal(classifier.classifyGuideSection(youSection), "sidebar-you");
  assert.equal(classifier.classifyGuideSection(standaloneYouSection), "sidebar-you");
});

test("isYouEntry detects mini sidebar You entry", () => {
  const miniYou = makeElement({
    tagName: "ytd-mini-guide-entry-renderer",
    children: [makeElement({ tagName: "a", attrs: { id: "endpoint", href: "/feed/you" } })],
  });
  const miniHome = makeElement({
    tagName: "ytd-mini-guide-entry-renderer",
    children: [makeElement({ tagName: "a", attrs: { id: "endpoint", href: "/" } })],
  });

  assert.equal(classifier.isYouEntry(miniYou), true);
  assert.equal(classifier.isYouEntry(miniHome), false);
});

test("isCreateTopbarButton matches Create button but never Sign In, Avatar, or Settings", () => {
  const modernCreateBtn = makeElement({
    tagName: "ytd-button-renderer",
    textContent: "Create",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Create" } })],
  });

  const legacyCreateBtn = makeElement({
    tagName: "ytd-topbar-menu-button-renderer",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Create" } })],
  });

  const signInBtn = makeElement({
    tagName: "ytd-button-renderer",
    textContent: "Sign in",
    children: [
      makeElement({
        tagName: "a",
        attrs: { href: "https://accounts.google.com/ServiceLogin?service=youtube" },
      }),
    ],
  });

  const avatarBtn = makeElement({
    tagName: "ytd-topbar-menu-button-renderer",
    children: [makeElement({ tagName: "button", attrs: { id: "avatar-btn" } })],
  });

  const signedOutSettingsMenu = makeElement({
    tagName: "ytd-topbar-menu-button-renderer",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Settings" } })],
  });

  assert.equal(classifier.isCreateTopbarButton(modernCreateBtn), true);
  assert.equal(classifier.isCreateTopbarButton(legacyCreateBtn), true);
  assert.equal(classifier.isCreateTopbarButton(signInBtn), false);
  assert.equal(classifier.isCreateTopbarButton(avatarBtn), false);
  assert.equal(classifier.isCreateTopbarButton(signedOutSettingsMenu), false);

  assert.equal(classifier.isAvatarTopbarButton(avatarBtn), true);
  assert.equal(classifier.isAvatarTopbarButton(modernCreateBtn), false);
  assert.equal(classifier.isAvatarTopbarButton(signInBtn), false);
  assert.equal(classifier.isAvatarTopbarButton(signedOutSettingsMenu), false);
});

test("isWatchActionClutter matches Download/Clip/Thanks/Ask but preserves Share/Save/Subscribe", () => {
  const downloadBtn = makeElement({ tagName: "ytd-download-button-renderer" });
  const clipBtn = makeElement({
    tagName: "ytd-button-renderer",
    textContent: "Clip",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Clip" } })],
  });
  const thanksBtn = makeElement({
    tagName: "ytd-button-renderer",
    textContent: "Thanks",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Thanks" } })],
  });
  const askBtn = makeElement({
    tagName: "yt-button-view-model",
    textContent: "Ask",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Ask" } })],
  });
  const shareBtn = makeElement({
    tagName: "yt-button-view-model",
    textContent: "Share",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Share" } })],
  });
  const saveBtn = makeElement({
    tagName: "ytd-button-renderer",
    textContent: "Save",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Save to playlist" } })],
  });

  assert.equal(classifier.isWatchActionClutter(downloadBtn), true);
  assert.equal(classifier.isWatchActionClutter(clipBtn), true);
  assert.equal(classifier.isWatchActionClutter(thanksBtn), true);
  assert.equal(classifier.isWatchActionClutter(askBtn), true);
  assert.equal(classifier.isWatchActionClutter(shareBtn), false);
  assert.equal(classifier.isWatchActionClutter(saveBtn), false);
});

test("channel page classifiers match tabs, Join button, counts, and root paths cleanly", () => {
  const shortsTab = makeElement({ tagName: "yt-tab-shape", attrs: { "tab-title": "Shorts" } });
  const storeTab = makeElement({ tagName: "yt-tab-shape", attrs: { "tab-title": "Store" } });
  const postsTab = makeElement({ tagName: "yt-tab-shape", textContent: "Posts" });
  const videosTab = makeElement({ tagName: "yt-tab-shape", attrs: { "tab-title": "Videos" } });
  const homeTab = makeElement({ tagName: "yt-tab-shape", attrs: { "tab-title": "Home" } });

  assert.equal(classifier.classifyChannelTab(shortsTab), "channel-tab-shorts");
  assert.equal(classifier.classifyChannelTab(storeTab), "channel-tab-extra");
  assert.equal(classifier.classifyChannelTab(postsTab), "channel-tab-extra");
  assert.equal(classifier.classifyChannelTab(videosTab), null);
  assert.equal(classifier.classifyChannelTab(homeTab), null);

  const joinBtn = makeElement({
    tagName: "yt-button-view-model",
    textContent: "Join",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Join this channel" } })],
  });
  const subscribeBtn = makeElement({
    tagName: "yt-button-view-model",
    textContent: "Subscribe",
    children: [makeElement({ tagName: "button", attrs: { "aria-label": "Subscribe" } })],
  });
  assert.equal(classifier.isChannelJoinButton(joinBtn), true);
  assert.equal(classifier.isChannelJoinButton(subscribeBtn), false);

  assert.equal(classifier.isChannelCountText("342M subscribers"), true);
  assert.equal(classifier.isChannelCountText("820 videos"), true);
  assert.equal(classifier.isChannelCountText("@MrBeast"), false);
  assert.equal(classifier.isChannelCountText("@videos"), false);

  assert.equal(classifier.isChannelRootPath("/@MrBeast"), true);
  assert.equal(classifier.isChannelRootPath("/@MrBeast/"), true);
  assert.equal(classifier.isChannelRootPath("/channel/UCX6OQ3DkcsbYNE6H8uQQuVA"), true);
  assert.equal(classifier.isChannelRootPath("/@MrBeast/featured"), false);
  assert.equal(classifier.isChannelRootPath("/@MrBeast/videos"), false);
  assert.equal(classifier.isChannelRootPath("/watch"), false);

  assert.equal(classifier.isChannelPath("/@MrBeast"), true);
  assert.equal(classifier.isChannelPath("/@MrBeast/videos"), true);
  assert.equal(classifier.isChannelPath("/channel/UCX6OQ3DkcsbYNE6H8uQQuVA/playlists"), true);
  assert.equal(classifier.isChannelPath("/watch"), false);
  assert.equal(classifier.isChannelPath("/"), false);
});

test("ClassModeEngine enforces video lock, rolling skip quota, scrub blocking, free rewind, and completion unlock", () => {
  const engine = new modes.ClassModeEngine();
  const baseWall = 1_700_000_000_000;
  const duration = 600_000; // 10 min

  // Initial tick locks onto vidA
  const t0 = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 0,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(t0.type, modes.DecisionType.NORMAL);
  assert.equal(engine.isLocked(), true);
  assert.equal(engine.shouldBlockVideoSwitch("vidB7654321"), true);
  assert.equal(engine.shouldBlockVideoSwitch("vidA1234567"), false);

  // Normal playback advances watched high-water mark to 10s
  const t1 = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 10_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 10_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(t1.type, modes.DecisionType.NORMAL);

  // Rewind to 3s is ALWAYS free
  const rewind = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 3_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 11_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(rewind.type, modes.DecisionType.REWIND_OR_REPLAY);
  assert.equal(rewind.remainingSkips, 2);

  // Large forward scrub (+120s) is blocked and snaps back to 10s
  const scrub = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 130_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 13_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(scrub.type, modes.DecisionType.BLOCK_SCRUB_AHEAD);
  assert.equal(scrub.shouldSnapBack, true);
  assert.equal(scrub.snapBackToMs, 10_000);

  // Two short 10s forward skips allowed, third blocked by quota
  const s1 = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 20_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 16_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(s1.type, modes.DecisionType.SKIP_ALLOWED);
  assert.equal(s1.remainingSkips, 1);

  const s2 = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 30_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 17_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(s2.type, modes.DecisionType.SKIP_ALLOWED);
  assert.equal(s2.remainingSkips, 0);

  const s3 = engine.onVideoTimeTick({
    videoId: "vidA1234567",
    videoTimeMs: 40_000,
    videoLengthMs: duration,
    isLive: false,
    playbackSpeed: 1,
    nowWallMs: baseWall + 18_000,
    enforceSkipQuota: true,
    enforceVideoLock: true,
    maxSkips: 2,
    windowMinutes: 10,
  });
  assert.equal(s3.type, modes.DecisionType.BLOCK_QUOTA_EXCEEDED);
  assert.equal(s3.shouldSnapBack, true);
  assert.equal(s3.snapBackToMs, 30_000);

  // Serialization & restore preserves lock, resume position, playlist ID, progress %, and active quota tokens
  engine.setLockedPlaylistId("PLcourse123");
  const saved = engine.serializeState(baseWall + 19_000, 10);
  const restored = new modes.ClassModeEngine();
  restored.restoreState(saved, baseWall + 25_000, 10);
  assert.equal(restored.getLockedVideoId(), "vidA1234567");
  assert.equal(restored.getLockedPlaylistId(), "PLcourse123");
  assert.equal(restored.getLockedResumeSeconds(), 30);
  assert.equal(restored.getProgressPercent(), 5);
  assert.equal(restored.getRemainingSkips(baseWall + 25_000, 2, 10), 0);

  assert.equal(
    modes.extractPlaylistIdFromUrl("https://www.youtube.com/watch?v=abc12345678&list=PLcourse123"),
    "PLcourse123"
  );
  assert.equal(modes.extractPlaylistIdFromUrl("https://www.youtube.com/watch?v=abc12345678"), null);

  // Playback completion unlocks cleanly
  assert.equal(restored.onPlaybackEnded("vidA1234567"), true);
  assert.equal(restored.isLocked(), false);

  // Single-video Class Mode locks one video, persists, and auto-exits on completion
  const single = new modes.ClassModeEngine();
  single.startSingleVideoMode("oneVid99999", false);
  assert.equal(single.isSingleVideoActive(), true);
  assert.equal(single.shouldBlockVideoSwitch("otherVid111"), true);
  const singleSaved = single.serializeState(baseWall, 10);
  const singleRestored = new modes.ClassModeEngine();
  singleRestored.restoreState(singleSaved, baseWall + 5000, 10);
  assert.equal(singleRestored.isSingleVideoActive(), true);
  assert.equal(singleRestored.getSingleVideoId(), "oneVid99999");
  assert.equal(singleRestored.onPlaybackEnded("oneVid99999"), true);
  assert.equal(singleRestored.isSingleVideoActive(), false);
});

test("Ghost Mode history, auto-ghost channels, URL extraction, and DNR rules work cleanly", () => {
  assert.equal(modes.extractVideoIdFromUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(modes.extractVideoIdFromUrl("/shorts/abc123XYZ_9"), "abc123XYZ_9");
  assert.equal(modes.extractVideoIdFromUrl("/feed/subscriptions"), null);

  let hist = modes.upsertGhostHistoryEntry([], {
    videoId: "vid11111111",
    title: "Lecture 1",
    channelName: "MIT OCW",
    positionMs: 120_000,
    durationMs: 3600_000,
    watchedAtMs: 1000,
  });
  hist = modes.upsertGhostHistoryEntry(hist, {
    videoId: "vid11111111",
    title: "",
    channelName: "",
    positionMs: 300_000,
    durationMs: 0,
    watchedAtMs: 2000,
  });
  assert.equal(hist.length, 1);
  assert.equal(hist[0].title, "Lecture 1");
  assert.equal(hist[0].channelName, "MIT OCW");
  assert.equal(hist[0].positionMs, 300_000);
  assert.equal(hist[0].durationMs, 3600_000);

  let channels = modes.upsertGhostChannel([], { name: "Veritasium", handle: "@veritasium" });
  assert.equal(modes.matchesGhostChannel(channels, "Veritasium", ""), true);
  assert.equal(modes.matchesGhostChannel(channels, "", "@veritasium"), true);
  assert.equal(modes.matchesGhostChannel(channels, "Other", "@other"), false);
  channels = modes.removeGhostChannel(channels, "@veritasium");
  assert.equal(channels.length, 0);

  const globalRules = background.buildGhostRules(1001, null, true);
  assert.equal(
    globalRules.length,
    background.GHOST_BLOCK_PATTERNS.length + background.GHOST_ANONYMIZE_PATTERNS.length
  );
  assert.equal(globalRules[0].action.type, "block");
  assert.equal(globalRules[globalRules.length - 1].action.type, "modifyHeaders");
  assert.equal("tabIds" in globalRules[0].condition, false);

  const tabRules = background.buildGhostRules(2001, [42], false);
  assert.equal(tabRules.length, background.GHOST_BLOCK_PATTERNS.length);
  assert.deepEqual(tabRules[0].condition.tabIds, [42]);
});
