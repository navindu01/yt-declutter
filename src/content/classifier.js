(function initClassifier(root) {
  "use strict";

  const EXPLORE_HREF_PATTERNS = [
    "/feed/trending",
    "/gaming",
    "/feed/storefront",
    "/feed/courses_destination",
    "/playables",
    "/podcasts",
    "/shopping",
    "/channel/UC-9-kyTW8ZkZNDHQJ6FgpwQ", // Music
    "/channel/UC4R8DWoMoI7CAwX8_LjQHig", // Live
    "/channel/UCYfdidRxbB8Qhf0Nx7ioOYw", // News
    "/channel/UCEgdi0XIXXZ-qJOFPf4JSKw", // Sports
    "/channel/UCrpQ4p1Ql_hG8rKXIKM1MOQ", // Fashion & Beauty
  ];

  const MORE_FROM_YT_HREF_PATTERNS = [
    "music.youtube.com",
    "youtubekids.com",
    "tv.youtube.com",
    "/premium",
  ];

  const UTILITY_HREF_PATTERNS = [
    "/account",
    "/reporthistory",
  ];

  const YOU_HREF_PATTERNS = [
    "/feed/you",
    "/feed/history",
    "/feed/playlists",
    "/feed/library",
    "/feed/downloads",
    "/feed/clips",
    "/playlist?list=WL",
    "/playlist?list=LL",
  ];

  const CREATE_LABEL_REGEX = /\b(create|upload|crear|cr[ée]er|erstellen|создать|作成|만들기)\b/i;
  const WATCH_ACTION_CLUTTER_REGEX = /\b(clip|thanks|super thanks|download|ask|remix|shop)\b/i;
  const CHANNEL_EXTRA_TAB_REGEX =
    /^(store|shop|posts|community|podcasts|releases|courses|membership|channels)$/i;
  const CHANNEL_JOIN_REGEX = /^(join|join this channel)$/i;
  const CHANNEL_COUNT_REGEX = /\b(subscribers?|videos?)\b/i;
  const CHANNEL_ROOT_PATH_REGEX = /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/?$/i;
  const CHANNEL_ANY_PATH_REGEX = /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)(\/|$)/i;

  function normalizeText(value) {
    return (value || "").replace(/\s+/g, " ").trim();
  }

  function hasMatchingHref(hrefs, patterns) {
    return hrefs.some((href) =>
      patterns.some((pattern) => href === pattern || href.includes(pattern))
    );
  }

  function hasMoreFromYouTubeHref(hrefs) {
    if (hasMatchingHref(hrefs, MORE_FROM_YT_HREF_PATTERNS)) {
      return true;
    }
    // Match YouTube Studio promo link in "More from YouTube", but NOT personal
    // "Your videos" links (studio.youtube.com/channel/.../videos) inside the "You" section.
    return hrefs.some(
      (href) =>
        href.includes("studio.youtube.com") &&
        !href.includes("/channel/") &&
        !href.includes("/videos")
    );
  }

  function extractHrefs(element) {
    const anchors = element.querySelectorAll ? element.querySelectorAll("a[href]") : [];
    const hrefs = [];
    for (const anchor of anchors) {
      const href = anchor.getAttribute("href");
      if (href) {
        hrefs.push(href);
      }
    }
    return hrefs;
  }

  function extractSectionTitle(section) {
    const titleEl =
      section.querySelector &&
      (section.querySelector("#guide-section-title") ||
        section.querySelector("#header-entry #endpoint .title") ||
        section.querySelector("#header-entry yt-formatted-string"));
    return normalizeText(titleEl && titleEl.textContent);
  }

  function isShortsEntry(entry) {
    if (!entry || !entry.querySelector) return false;
    const anchor = entry.querySelector("a#endpoint, a");
    const href = (anchor && anchor.getAttribute("href")) || "";
    if (href === "/shorts" || href.startsWith("/shorts/") || href.startsWith("/shorts?")) {
      return true;
    }

    const titleAttr = normalizeText(anchor && anchor.getAttribute("title"));
    if (titleAttr.toLowerCase() === "shorts") {
      return true;
    }

    const labelEl = entry.querySelector("yt-formatted-string.title, .title, yt-formatted-string");
    const labelText = normalizeText(labelEl && labelEl.textContent);
    return labelText.toLowerCase() === "shorts";
  }

  function isYouEntry(entry) {
    if (!entry || !entry.querySelector) return false;
    const anchor = entry.querySelector("a#endpoint, a");
    const href = (anchor && anchor.getAttribute("href")) || "";
    return href === "/feed/you" || href === "/feed/library";
  }

  function classifyGuideSection(section) {
    if (!section) return null;

    const hrefs = extractHrefs(section);
    const title = extractSectionTitle(section).toLowerCase();

    // Never hide the primary Home navigation section as a whole
    const hasHomeLink = hrefs.some((href) => href === "/" || href === "/?bp=wgUCEAE%3D");
    if (hasHomeLink) {
      return null;
    }

    // 1. "You" / Library section — check FIRST because it can contain "Your videos"
    // (studio.youtube.com/channel/.../videos) and "Your movies" (/feed/storefront),
    // which would otherwise overlap with "More from YouTube" or "Explore".
    if (title === "you" || hasMatchingHref(hrefs, YOU_HREF_PATTERNS)) {
      return "sidebar-you";
    }

    // 2. Subscriptions list section — check before Explore in case the user is
    // subscribed to official topic channels (Music, Gaming, News, etc.).
    const hasHandleChannelLinks = hrefs.some(
      (href) => href.startsWith("/@") || href.startsWith("/c/")
    );
    if (
      title === "subscriptions" ||
      hrefs.includes("/feed/channels") ||
      hrefs.includes("/feed/subscriptions") ||
      hasHandleChannelLinks
    ) {
      return "sidebar-subscriptions";
    }

    // 3. More from YouTube section
    if (title.includes("more from youtube") || hasMoreFromYouTubeHref(hrefs)) {
      return "sidebar-more";
    }

    // 4. Explore section
    if (title === "explore" || hasMatchingHref(hrefs, EXPLORE_HREF_PATTERNS)) {
      return "sidebar-explore";
    }

    // 5. Utility section (Settings, Report history, Help, Send feedback)
    if (hasMatchingHref(hrefs, UTILITY_HREF_PATTERNS)) {
      return "sidebar-utility";
    }

    return null;
  }

  function isCreateTopbarButton(element) {
    if (!element || !element.tagName) return false;
    const tag = element.tagName.toLowerCase();
    if (tag !== "ytd-button-renderer" && tag !== "ytd-topbar-menu-button-renderer") {
      return false;
    }

    // Never match Sign In button, avatar button, or notifications
    if (
      element.querySelector &&
      (element.querySelector('a[href*="accounts.google.com"]') ||
        element.querySelector("#avatar-btn") ||
        element.querySelector("img#img"))
    ) {
      return false;
    }

    // In modern YouTube topbar #buttons, a ytd-button-renderer without accounts.google.com is Create
    if (tag === "ytd-button-renderer") {
      return true;
    }

    // For older ytd-topbar-menu-button-renderer, check label/text/upload href so we don't hide signed-out 3-dot Settings
    const button = element.querySelector && element.querySelector("button, a");
    const ariaLabel = normalizeText(button && button.getAttribute("aria-label"));
    const title = normalizeText(button && button.getAttribute("title"));
    const text = normalizeText(element.textContent);
    const href = (button && button.getAttribute("href")) || "";

    if (
      CREATE_LABEL_REGEX.test(ariaLabel) ||
      CREATE_LABEL_REGEX.test(title) ||
      CREATE_LABEL_REGEX.test(text) ||
      href.includes("/upload") ||
      href.includes("studio.youtube.com")
    ) {
      return true;
    }

    return false;
  }

  function isAvatarTopbarButton(element) {
    if (!element || !element.tagName) return false;
    if (element.tagName.toLowerCase() !== "ytd-topbar-menu-button-renderer") {
      return false;
    }
    return Boolean(
      element.querySelector && (element.querySelector("#avatar-btn") || element.querySelector("img#img"))
    );
  }

  function isWatchActionClutter(element) {
    if (!element || !element.tagName) return false;
    const tag = element.tagName.toLowerCase();
    if (tag === "ytd-download-button-renderer") {
      return true;
    }
    if (tag !== "ytd-button-renderer" && tag !== "yt-button-view-model") {
      return false;
    }

    const button = element.querySelector && element.querySelector("button, a");
    const ariaLabel = normalizeText(button && button.getAttribute("aria-label"));
    const title = normalizeText(button && button.getAttribute("title"));
    const text = normalizeText(element.textContent);

    return (
      WATCH_ACTION_CLUTTER_REGEX.test(ariaLabel) ||
      WATCH_ACTION_CLUTTER_REGEX.test(title) ||
      WATCH_ACTION_CLUTTER_REGEX.test(text)
    );
  }

  function classifyChannelTab(tabElement) {
    if (!tabElement) return null;
    const titleAttr = normalizeText(tabElement.getAttribute && tabElement.getAttribute("tab-title"));
    const label = titleAttr || normalizeText(tabElement.textContent);
    if (!label) return null;
    if (/^shorts$/i.test(label)) {
      return "channel-tab-shorts";
    }
    if (CHANNEL_EXTRA_TAB_REGEX.test(label)) {
      return "channel-tab-extra";
    }
    return null;
  }

  function isChannelJoinButton(element) {
    if (!element) return false;
    const button = element.querySelector && element.querySelector("button, a");
    const ariaLabel = normalizeText(button && button.getAttribute("aria-label"));
    const text = normalizeText(element.textContent);
    return CHANNEL_JOIN_REGEX.test(ariaLabel) || CHANNEL_JOIN_REGEX.test(text);
  }

  function isChannelCountText(text) {
    const clean = normalizeText(text);
    if (!clean || clean.startsWith("@")) return false;
    return CHANNEL_COUNT_REGEX.test(clean);
  }

  function isChannelRootPath(pathname) {
    return CHANNEL_ROOT_PATH_REGEX.test(pathname || "");
  }

  function isChannelPath(pathname) {
    return CHANNEL_ANY_PATH_REGEX.test(pathname || "");
  }

  function tagElementRole(el, role) {
    if (!el || !el.setAttribute) return;
    if (role) {
      if (el.getAttribute("data-ytd-role") !== role) {
        el.setAttribute("data-ytd-role", role);
      }
    } else if (el.hasAttribute && el.hasAttribute("data-ytd-role")) {
      el.removeAttribute("data-ytd-role");
    }
  }

  function scanAndTagDOM(doc, opts) {
    if (!doc || !doc.querySelectorAll) return;

    const options = opts || {};
    const scanTopbar = options.topbar !== false;
    const scanSidebar = options.sidebar !== false;
    const scanWatch = options.watch !== false;
    const scanChannel = options.channel !== false;

    // 1. Tag top bar Create and Avatar buttons
    if (scanTopbar) {
      const topbarButtons = doc.querySelectorAll(
        "ytd-masthead #buttons > ytd-button-renderer, ytd-masthead #buttons > ytd-topbar-menu-button-renderer"
      );
      for (const btn of topbarButtons) {
        if (isCreateTopbarButton(btn)) {
          tagElementRole(btn, "top-create");
        } else if (isAvatarTopbarButton(btn)) {
          tagElementRole(btn, "top-avatar");
        } else {
          tagElementRole(btn, null);
        }
      }
    }

    // 2. Tag sidebar entries & sections (skipped when sidebar is hidden or in Word Rail mode)
    if (scanSidebar) {
      const fullGuideEntries = doc.querySelectorAll("ytd-guide-renderer ytd-guide-entry-renderer");
      for (const entry of fullGuideEntries) {
        tagElementRole(entry, isShortsEntry(entry) ? "sidebar-shorts" : null);
      }

      const miniGuideEntries = doc.querySelectorAll(
        "ytd-mini-guide-renderer ytd-mini-guide-entry-renderer"
      );
      for (const entry of miniGuideEntries) {
        if (isShortsEntry(entry)) {
          tagElementRole(entry, "sidebar-shorts");
        } else if (isYouEntry(entry)) {
          tagElementRole(entry, "sidebar-you");
        } else {
          tagElementRole(entry, null);
        }
      }

      const collapsibleSections = doc.querySelectorAll(
        "ytd-guide-renderer ytd-guide-collapsible-section-entry-renderer"
      );
      for (const subsection of collapsibleSections) {
        tagElementRole(subsection, classifyGuideSection(subsection));
      }

      const guideSections = doc.querySelectorAll(
        "ytd-guide-renderer #sections > ytd-guide-section-renderer"
      );
      for (const section of guideSections) {
        tagElementRole(section, classifyGuideSection(section));
      }
    }

    // 3. Tag noisy watch page action buttons (Download, Clip, Thanks, Ask, Remix)
    if (scanWatch) {
      const watchActions = doc.querySelectorAll(
        "ytd-watch-metadata #actions ytd-button-renderer, ytd-watch-metadata #actions yt-button-view-model, ytd-watch-metadata #actions ytd-download-button-renderer"
      );
      for (const action of watchActions) {
        tagElementRole(action, isWatchActionClutter(action) ? "watch-action-clutter" : null);
      }
    }

    // 4. Tag channel page tabs, Join buttons, and subscriber/video counts
    if (scanChannel) {
      const channelTabs = doc.querySelectorAll(
        'ytd-browse[page-subtype="channels"] yt-tab-shape, ytd-browse[page-subtype="channels"] tp-yt-paper-tab'
      );
      for (const tab of channelTabs) {
        tagElementRole(tab, classifyChannelTab(tab));
      }

      const channelActions = doc.querySelectorAll(
        'ytd-browse[page-subtype="channels"] yt-flexible-actions-view-model yt-button-view-model, ytd-browse[page-subtype="channels"] #page-header yt-button-view-model, ytd-browse[page-subtype="channels"] #channel-header ytd-button-renderer'
      );
      for (const btn of channelActions) {
        tagElementRole(btn, isChannelJoinButton(btn) ? "channel-join" : null);
      }

      const channelMetaSpans = doc.querySelectorAll(
        'ytd-browse[page-subtype="channels"] yt-content-metadata-view-model span[role="text"]'
      );
      for (const span of channelMetaSpans) {
        const isCount = isChannelCountText(span.textContent);
        tagElementRole(span, isCount ? "channel-count" : null);
        const prev = span.previousElementSibling;
        if (prev && prev.classList && prev.classList.contains("yt-content-metadata-view-model__delimiter")) {
          tagElementRole(prev, isCount ? "channel-count" : null);
        }
      }
    }
  }

  const api = {
    isShortsEntry,
    isYouEntry,
    classifyGuideSection,
    isCreateTopbarButton,
    isAvatarTopbarButton,
    isWatchActionClutter,
    classifyChannelTab,
    isChannelJoinButton,
    isChannelCountText,
    isChannelRootPath,
    isChannelPath,
    scanAndTagDOM,
  };

  root.YTDeclutter = Object.assign(root.YTDeclutter || {}, { classifier: api });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
