(function initUI(root) {
  "use strict";

  const ytDeclutter = root.YTDeclutter || {};
  const settingsApi = ytDeclutter.settings;
  if (!settingsApi) return;

  const RECENT_SEARCHES_KEY = "__yt_declutter_recent_searches_v1__";
  const MAX_RECENT_SEARCHES = 6;

  const NAV_ITEMS = [
    { label: "home", path: "/" },
    { label: "subscriptions", path: "/feed/subscriptions" },
    { label: "history", path: "/feed/history" },
    { label: "playlists", path: "/feed/playlists" },
    { label: "watch later", path: "/playlist?list=WL" },
    { label: "liked", path: "/playlist?list=LL" },
    { label: "you", path: "/feed/you" },
  ];

  const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || "");
  const MOD_KEY = IS_MAC ? "⌘k" : "ctrl k";

  function esc(str) {
    return String(str || "").replace(/[&<>"]/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
    })[ch]);
  }

  function isEditing(event) {
    const target = event.composedPath && event.composedPath()[0];
    if (!target || !target.tagName) return false;
    return Boolean(target.isContentEditable || /^(input|textarea|select)$/i.test(target.tagName));
  }

  function matchCurrentNavPath(pathname, search) {
    const full = pathname + (search || "");
    for (const item of NAV_ITEMS) {
      if (item.path.includes("?")) {
        if (full === item.path) return item.path;
      } else if (item.path === "/") {
        if (pathname === "/" || pathname === "") return "/";
      } else if (pathname === item.path || pathname.startsWith(item.path + "/")) {
        return item.path;
      }
    }
    return null;
  }

  function readRecentSearches() {
    try {
      const raw = globalThis.localStorage && globalThis.localStorage.getItem(RECENT_SEARCHES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? parsed.filter((x) => typeof x === "string" && x.trim()).slice(0, MAX_RECENT_SEARCHES)
        : [];
    } catch {
      return [];
    }
  }

  function writeRecentSearches(list) {
    try {
      if (globalThis.localStorage) {
        globalThis.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(list.slice(0, MAX_RECENT_SEARCHES)));
      }
    } catch {
      // Ignore storage errors
    }
  }

  function addRecentSearch(query) {
    const q = (query || "").trim();
    if (!q) return;
    const prev = readRecentSearches().filter((item) => item.toLowerCase() !== q.toLowerCase());
    writeRecentSearches([q, ...prev].slice(0, MAX_RECENT_SEARCHES));
  }

  function removeRecentSearch(query) {
    const q = (query || "").trim().toLowerCase();
    const next = readRecentSearches().filter((item) => item.toLowerCase() !== q);
    writeRecentSearches(next);
  }

  function mountUi(deps) {
    const host = document.createElement("yt-declutter-ui");
    host.style.cssText = "all:initial;position:fixed;inset:0 auto auto 0;z-index:2147483000;";
    const shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `<style>${STYLE}</style>
      <nav class="rail" aria-label="yt declutter navigation" hidden>
        <div class="items"></div>
        <div class="gap"></div>
        <a href="#" data-act="search" class="rail-search-item"><span>search</span><kbd>/</kbd></a>
      </nav>
      <div class="mode-badges" hidden>
        <button type="button" class="badge badge-ghost" hidden></button>
        <button type="button" class="badge badge-class" hidden></button>
      </div>
      <div class="toast" hidden></div>`;

    document.documentElement.append(host);

    const $ = (q) => shadow.querySelector(q);
    const rail = $(".rail");
    const railItems = $(".items");
    const railSearchItem = $(".rail-search-item");
    const modeBadges = $(".mode-badges");
    const ghostBadge = $(".badge-ghost");
    const classBadge = $(".badge-class");
    const toastEl = $(".toast");

    // Lazy-mounted modal refs (allocated only on first open to minimize per-tab RAM)
    let scrim = null;
    let input = null;
    let list = null;

    let ghostScrim = null;
    let ghostInput = null;
    let ghostList = null;
    let ghostMeta = null;
    let ghostToggleBtn = null;
    let ghostClearBtn = null;
    let ghostTabs = [];
    let ghostTimerBtns = [];
    let ghostCurChannelBtn = null;

    let classScrim = null;
    let classStatusVal = null;
    let classProgWrap = null;
    let classProgFill = null;
    let classProgPct = null;
    let classSkipsVal = null;
    let classSpeedVal = null;
    let classTimerBtns = [];
    let classHoldBtn = null;
    let classHoldFill = null;
    let classExitBtn = null;

    let doneScrim = null;
    let doneNextBtn = null;

    // Isolate typing from YouTube's single-key video shortcuts (k, f, m, j, l, /)
    for (const evt of ["keydown", "keyup", "keypress"]) {
      shadow.addEventListener(evt, (e) => e.stopPropagation());
    }

    let toastTimer = 0;
    function toast(message, action) {
      toastEl.textContent = message;
      if (action && action.label && typeof action.run === "function") {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = action.label;
        btn.onclick = () => {
          toastEl.hidden = true;
          action.run();
        };
        toastEl.append(" · ", btn);
      }
      toastEl.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => {
        toastEl.hidden = true;
      }, action ? 3600 : 2800);
    }

    let lastRailKey = "";
    function drawRail() {
      const s = deps.getSettings();
      const showRail = Boolean(s.enabled && s.sidebarMode === "rail");
      if (rail.hidden !== !showRail) rail.hidden = !showRail;
      if (!showRail) return;

      const current = matchCurrentNavPath(location.pathname, location.search);
      const isSearchRoute = location.pathname === "/results";
      const key = `${s.compactSidebar}|${s.centerSidebarText}|${s.fontFace}|${s.sidebarActiveStyle}|${s.labelCase}|${current}|${isSearchRoute}`;
      if (key === lastRailKey) return;
      lastRailKey = key;

      rail.classList.toggle("compact", Boolean(s.compactSidebar));
      rail.classList.toggle("centered", Boolean(s.centerSidebarText));
      rail.classList.toggle("mono", s.fontFace === "mono");
      rail.dataset.active = s.sidebarActiveStyle || "dot";

      const useLower = s.labelCase === "lower";

      railItems.innerHTML = NAV_ITEMS.map((item) => {
        const isCurrent = item.path === current;
        const text = useLower ? item.label : item.label.replace(/\b\w/g, (c) => c.toUpperCase());
        return `<a href="${esc(item.path)}" data-go="${esc(item.path)}" class="${isCurrent ? "on" : ""}"><span>${esc(text)}</span></a>`;
      }).join("");

      const searchLabel = railSearchItem.querySelector("span");
      if (searchLabel) {
        searchLabel.textContent = useLower ? "search" : "Search";
      }
      railSearchItem.classList.toggle("on", isSearchRoute);
    }

    rail.addEventListener("click", (e) => {
      const link = e.target.closest("a");
      if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (link.dataset.go) {
        deps.navigate(link.dataset.go);
      } else if (link.dataset.act === "search") {
        open("");
      }
    });

    // ---------- Pure x-minimal Search Modal (no tune settings) ----------
    let sel = 0;
    let shown = [];
    let suggestions = [];
    let suggestTimer = 0;
    let suggestAsk = 0;

    function askSuggestions() {
      clearTimeout(suggestTimer);
      const q = input.value.trim();
      const lookup = q.startsWith("@") ? q.slice(1).trim() : q;
      if (!lookup || typeof deps.suggest !== "function") {
        suggestions = [];
        return;
      }
      const ask = ++suggestAsk;
      suggestTimer = window.setTimeout(() => {
        Promise.resolve(deps.suggest(lookup)).then((results) => {
          if (ask !== suggestAsk || !scrim || scrim.hidden) return;
          suggestions = Array.isArray(results) ? results : [];
          drawList();
        });
      }, 110);
    }

    function runSearch(query) {
      const trimmed = (query || "").trim();
      if (!trimmed) return;
      addRecentSearch(trimmed);
      deps.search(trimmed);
    }

    function buildItems(rawQuery) {
      const query = (rawQuery || "").trim();
      const q = query.toLowerCase();
      const recents = readRecentSearches();
      const localChannels = (deps.getChannels && deps.getChannels()) || [];

      const goItems = NAV_ITEMS.map((item) => ({
        group: "go",
        label: item.label,
        hint: item.path,
        run: () => deps.navigate(item.path),
      }));

      if (!q) {
        const recentItems = recents.map((term) => ({
          group: "recent",
          label: term,
          hint: "search",
          recentTerm: term,
          run: () => runSearch(term),
        }));
        return [...recentItems, ...goItems];
      }

      const searchAction = {
        group: "search",
        label: `search youtube for “${query}”`,
        hint: "",
        run: () => runSearch(query),
      };

      // Normalize both rich suggestion objects and plain strings
      const normalizedSuggests = suggestions
        .map((entry) => (typeof entry === "string" ? { text: entry } : entry))
        .filter((entry) => entry && typeof entry.text === "string" && entry.text.trim());

      // Combine live YouTube channel matches (e.g. MrBeast, MKBHD) with local subscribed channels
      const channelQuery = q.replace(/^@/, "").trim();
      const mergedChannels = [];
      const seenChannelKeys = new Set();

      const pushChannel = (ch) => {
        if (!ch || !ch.href) return;
        const key = (ch.handle || ch.href).toLowerCase();
        if (seenChannelKeys.has(key)) return;
        seenChannelKeys.add(key);
        mergedChannels.push(ch);
      };

      for (const entry of normalizedSuggests) {
        if (entry.channel) pushChannel(entry.channel);
      }

      if (channelQuery) {
        for (const ch of localChannels) {
          if (
            ch.name.toLowerCase().includes(channelQuery) ||
            (ch.handle && ch.handle.toLowerCase().includes(channelQuery))
          ) {
            pushChannel(ch);
          }
        }
      }

      const matchedChannels = mergedChannels.slice(0, 5).map((ch) => ({
        group: "channels",
        label: ch.name,
        channel: ch,
        hint: "channel",
        run: () => deps.navigate(ch.href),
      }));

      if (q.startsWith("@")) {
        return [...matchedChannels, searchAction];
      }

      const matchedRecent = recents
        .filter((term) => term.toLowerCase().includes(q) && term.toLowerCase() !== q)
        .slice(0, 3)
        .map((term) => ({
          group: "recent",
          label: term,
          hint: "search",
          recentTerm: term,
          fillValue: term,
          run: () => runSearch(term),
        }));

      const seenLower = new Set([q, ...matchedRecent.map((r) => r.label.toLowerCase())]);
      const suggestItems = [];
      for (const entry of normalizedSuggests) {
        if (entry.channel) continue; // Shown cleanly under "channels"
        const term = entry.text.trim();
        const lower = term.toLowerCase();
        if (!entry.entity && seenLower.has(lower)) continue;
        seenLower.add(lower);

        if (entry.entity) {
          suggestItems.push({
            group: "suggestions",
            label: entry.entity.title,
            entity: entry.entity,
            hint: "",
            fillValue: entry.entity.title,
            run: () => runSearch(entry.entity.title),
          });
        } else {
          suggestItems.push({
            group: "suggestions",
            label: term,
            hint: "",
            fillValue: term,
            run: () => runSearch(term),
          });
        }
        if (suggestItems.length >= 7) break;
      }

      const matchedGo = goItems.filter(
        (item) => item.label.toLowerCase().includes(q) || item.hint.toLowerCase().includes(q)
      );

      return [searchAction, ...matchedChannels, ...suggestItems, ...matchedRecent, ...matchedGo];
    }

    function highlightMatch(label) {
      const q = input.value.trim().replace(/^@/, "").toLowerCase();
      if (!q) return esc(label);
      const idx = label.toLowerCase().indexOf(q);
      if (idx < 0) return esc(label);
      return `${esc(label.slice(0, idx))}<mark>${esc(label.slice(idx, idx + q.length))}</mark>${esc(label.slice(idx + q.length))}`;
    }

    function drawList() {
      shown = buildItems(input.value);
      sel = Math.min(sel, Math.max(0, shown.length - 1));

      let lastGroup = "";
      list.innerHTML = shown
        .map((item, idx) => {
          const head =
            item.group !== lastGroup ? `<div class="g">${esc(item.group)}</div>` : "";
          lastGroup = item.group;

          if (item.channel) {
            const ch = item.channel;
            const avatar = ch.avatar
              ? `<img class="av" src="${esc(ch.avatar)}" alt="" width="24" height="24" />`
              : `<span class="av"></span>`;
            const who = `<span class="who"><b>${highlightMatch(ch.name)}</b>${
              ch.handle ? `<span>${esc(ch.handle)}</span>` : ""
            }</span>`;
            return `${head}<div class="it ch${idx === sel ? " sel" : ""}" data-i="${idx}" role="option">${avatar}${who}<span class="hint">${esc(item.hint || "")}</span></div>`;
          }

          if (item.entity) {
            const ent = item.entity;
            const thumb = ent.thumbnail
              ? `<img class="av" src="${esc(ent.thumbnail)}" alt="" width="24" height="24" />`
              : `<span class="av"></span>`;
            const who = `<span class="who"><b>${highlightMatch(ent.title)}</b>${
              ent.subtitle ? `<span>${esc(ent.subtitle)}</span>` : ""
            }</span>`;
            return `${head}<div class="it ch${idx === sel ? " sel" : ""}" data-i="${idx}" role="option">${thumb}${who}<span class="hint"></span></div>`;
          }

          const removeBtn = item.recentTerm
            ? `<button type="button" class="rm" data-remove-recent="${esc(item.recentTerm)}" title="remove">×</button>`
            : "";

          const labelHtml =
            item.group === "search"
              ? `<span class="lab">${esc(item.label)}</span>`
              : `<span class="lab">${highlightMatch(item.label)}</span>`;

          return `${head}<div class="it${idx === sel ? " sel" : ""}" data-i="${idx}" role="option">${labelHtml}<span class="right">${removeBtn}<span class="hint">${esc(item.hint || "")}</span></span></div>`;
        })
        .join("");

      list.insertAdjacentHTML(
        "beforeend",
        `<div class="foot"><span>↑↓ move · ↵ search · @ channels</span><span>${MOD_KEY} · /</span></div>`
      );

      const selEl = list.querySelector(".sel");
      if (selEl && selEl.scrollIntoView) {
        selEl.scrollIntoView({ block: "nearest" });
      }
    }

    function ensureSearchModal() {
      if (scrim) return;
      const tpl = document.createElement("template");
      tpl.innerHTML = `<div class="scrim" hidden>
        <div class="pal" role="dialog" aria-label="search youtube">
          <label class="bar">
            <kbd>/</kbd>
            <input class="pal-input" spellcheck="false" autocomplete="off" placeholder="search youtube, channels, pages…" />
            <span class="esc">esc</span>
          </label>
          <div class="list" role="listbox"></div>
        </div>
      </div>`;
      shadow.append(tpl.content);
      scrim = $(".scrim");
      input = $(".pal-input");
      list = $(".list");

      scrim.addEventListener(
        "wheel",
        (e) => {
          const overList = e.composedPath().includes(list) && list.scrollHeight > list.clientHeight + 1;
          if (!overList) e.preventDefault();
        },
        { passive: false }
      );

      input.addEventListener("input", () => {
        sel = 0;
        askSuggestions();
        drawList();
      });

      input.addEventListener("keydown", (e) => {
        const item = shown[sel];
        if (e.key === "Escape") {
          close();
        } else if (e.key === "ArrowDown") {
          sel = Math.min(sel + 1, Math.max(0, shown.length - 1));
        } else if (e.key === "ArrowUp") {
          sel = Math.max(sel - 1, 0);
        } else if (e.key === "Tab" && item && item.fillValue) {
          input.value = item.fillValue;
          sel = 0;
          askSuggestions();
        } else if (e.key === "Enter" && item) {
          close();
          if (item.run) item.run();
        } else {
          return;
        }
        e.preventDefault();
        drawList();
      });

      list.addEventListener("mousemove", (e) => {
        const row = e.target.closest(".it");
        if (!row) return;
        const idx = Number(row.dataset.i);
        if (idx === sel) return;
        const prev = list.querySelector(".sel");
        if (prev) prev.classList.remove("sel");
        row.classList.add("sel");
        sel = idx;
      });

      list.addEventListener("click", (e) => {
        const rmBtn = e.target.closest("[data-remove-recent]");
        if (rmBtn) {
          e.stopPropagation();
          removeRecentSearch(rmBtn.dataset.removeRecent);
          drawList();
          input.focus();
          return;
        }
        const row = e.target.closest(".it");
        if (!row) return;
        const item = shown[Number(row.dataset.i)];
        if (!item) return;
        close();
        if (item.run) item.run();
      });

      scrim.addEventListener("mousedown", (e) => {
        if (e.target === scrim) close();
      });
    }

    function open(initialQuery) {
      ensureSearchModal();
      scrim.hidden = false;
      const defaultQuery =
        typeof initialQuery === "string"
          ? initialQuery
          : location.pathname === "/results"
          ? new URLSearchParams(location.search).get("search_query") || ""
          : "";
      input.value = defaultQuery;
      suggestions = [];
      sel = 0;
      askSuggestions();
      drawList();
      requestAnimationFrame(() => {
        input.focus();
        if (input.value) input.select();
      });
    }

    function close() {
      clearTimeout(suggestTimer);
      if (!scrim) return;
      scrim.hidden = true;
      input.blur();
      // Release suggestion objects and decoded avatar images when modal closes
      shown = [];
      suggestions = [];
      list.innerHTML = "";
    }

    // ---------- Ghost Modal (History + Timed Sessions + Auto-Ghost Channels) ----------
    let ghostHistoryEntries = [];
    let ghostChannelEntries = [];
    let ghostTab = "history";
    let clearArmed = false;

    function formatShortTime(ms) {
      const modesApi = root.YTDeclutter && root.YTDeclutter.modes;
      if (modesApi && modesApi.formatDurationShort) return modesApi.formatDurationShort(ms);
      const sec = Math.max(0, Math.floor((ms || 0) / 1000));
      return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    }

    function drawGhostHistory() {
      const q = (ghostInput.value || "").trim().toLowerCase();
      const s = deps.getSettings();
      const st = (deps.getModeStatus && deps.getModeStatus()) || {};

      for (const tabBtn of ghostTabs) {
        tabBtn.classList.toggle("on", tabBtn.dataset.gtab === ghostTab);
      }

      for (const tBtn of ghostTimerBtns) {
        const isActiveTimer = s.ghostMode && s.ghostTimer === tBtn.dataset.gtimer && st.ghostRemainingMin > 0;
        tBtn.classList.toggle("on", isActiveTimer);
      }

      const curCh = deps.getCurrentChannel ? deps.getCurrentChannel() : null;
      if (curCh && (curCh.name || curCh.handle)) {
        const modesApi = root.YTDeclutter && root.YTDeclutter.modes;
        const already =
          modesApi && modesApi.matchesGhostChannel(ghostChannelEntries, curCh.name, curCh.handle);
        ghostCurChannelBtn.hidden = false;
        ghostCurChannelBtn.classList.toggle("on", Boolean(already));
        ghostCurChannelBtn.textContent = already
          ? `✓ ${curCh.handle || curCh.name}`
          : `+ ${curCh.handle || curCh.name}`;
        ghostCurChannelBtn.title = already
          ? "Remove channel from auto-ghost list"
          : "Auto-ghost all videos from this channel";
      } else {
        ghostCurChannelBtn.hidden = true;
      }

      ghostToggleBtn.textContent = s.ghostMode ? "turn ghost off" : "turn ghost on";

      if (ghostTab === "channels") {
        ghostInput.placeholder = "filter auto-ghost channels…";
        ghostClearBtn.hidden = true;
        const filtered = ghostChannelEntries.filter((c) => {
          if (!q) return true;
          return (
            (c.name && c.name.toLowerCase().includes(q)) ||
            (c.handle && c.handle.toLowerCase().includes(q))
          );
        });
        ghostMeta.textContent = `${ghostChannelEntries.length} auto-ghost ${
          ghostChannelEntries.length === 1 ? "channel" : "channels"
        }`;
        if (!filtered.length) {
          ghostList.innerHTML = `<div class="ghost-empty">${
            q
              ? `no auto-ghost channels matching “${esc(q)}”`
              : "no auto-ghost channels yet — open a video or channel and click + above"
          }</div>`;
          return;
        }
        ghostList.innerHTML = filtered
          .map(
            (ch) => `<div class="it gh" data-gch-nav="${esc(ch.handle || "")}">
            <span class="gh-body">
              <span class="gh-title">${esc(ch.name)}</span>
              ${ch.handle ? `<span class="gh-sub">${esc(ch.handle)}</span>` : ""}
            </span>
            <button type="button" class="rm" data-gch-del="${esc(ch.handle || ch.name)}" title="remove">×</button>
          </div>`
          )
          .join("");
        return;
      }

      ghostInput.placeholder = "filter private ghost history…";
      const filtered = ghostHistoryEntries.filter((e) => {
        if (!q) return true;
        return (
          (e.title && e.title.toLowerCase().includes(q)) ||
          (e.channelName && e.channelName.toLowerCase().includes(q)) ||
          (e.videoId && e.videoId.toLowerCase().includes(q))
        );
      });

      ghostClearBtn.hidden = ghostHistoryEntries.length === 0;
      ghostClearBtn.textContent = clearArmed ? "confirm clear?" : "clear history";
      ghostMeta.textContent = `${ghostHistoryEntries.length} ${
        ghostHistoryEntries.length === 1 ? "video" : "videos"
      } · on-device only`;

      if (!filtered.length) {
        ghostList.innerHTML = `<div class="ghost-empty">${
          q ? `no ghost history matching “${esc(q)}”` : "no private ghost videos watched yet"
        }</div>`;
        return;
      }

      ghostList.innerHTML = filtered
        .map((entry) => {
          const pct =
            entry.durationMs > 0
              ? Math.min(100, Math.round((entry.positionMs / entry.durationMs) * 100))
              : 0;
          const posLabel =
            entry.positionMs >= 5000
              ? `${formatShortTime(entry.positionMs)}${
                  entry.durationMs > 0 ? ` / ${formatShortTime(entry.durationMs)}` : ""
                }`
              : entry.durationMs > 0
              ? formatShortTime(entry.durationMs)
              : "";

          return `<div class="it gh" data-ghost-vid="${esc(entry.videoId)}" data-ghost-pos="${Math.floor(
            (entry.positionMs || 0) / 1000
          )}">
            <span class="gh-body">
              <span class="gh-title">${esc(entry.title || entry.videoId)}</span>
              <span class="gh-sub">${esc(entry.channelName || "youtube")}${
            posLabel ? ` · ${esc(posLabel)}` : ""
          }</span>
              ${pct > 0 ? `<span class="gh-bar"><i style="width:${pct}%"></i></span>` : ""}
            </span>
            <button type="button" class="rm" data-ghost-del="${esc(entry.videoId)}" title="remove">×</button>
          </div>`;
        })
        .join("");
    }

    function ensureGhostModal() {
      if (ghostScrim) return;
      const tpl = document.createElement("template");
      tpl.innerHTML = `<div class="ghost-scrim" hidden>
        <div class="pal ghost-pal" role="dialog" aria-label="ghost mode panel">
          <label class="bar">
            <kbd>ghost</kbd>
            <input class="ghost-input" spellcheck="false" autocomplete="off" placeholder="filter private ghost history…" />
            <span class="esc">esc</span>
          </label>
          <div class="ghost-controls">
            <div class="ghost-tabs">
              <button type="button" class="gtab on" data-gtab="history">history</button>
              <button type="button" class="gtab" data-gtab="channels">auto-ghost channels</button>
            </div>
            <div class="ghost-timers">
              <button type="button" class="tchip" data-gtimer="15">15m</button>
              <button type="button" class="tchip" data-gtimer="30">30m</button>
              <button type="button" class="tchip" data-gtimer="60">60m</button>
              <button type="button" class="tchip" data-gch-cur hidden></button>
            </div>
          </div>
          <div class="list ghost-list"></div>
          <div class="ghost-foot">
            <span class="ghost-meta">on-device only</span>
            <span class="ghost-actions">
              <button type="button" class="foot-link" data-ghost-toggle>toggle ghost</button>
              <button type="button" class="foot-link" data-ghost-clear>clear history</button>
            </span>
          </div>
        </div>
      </div>`;
      shadow.append(tpl.content);

      ghostScrim = $(".ghost-scrim");
      ghostInput = $(".ghost-input");
      ghostList = $(".ghost-list");
      ghostMeta = $(".ghost-meta");
      ghostToggleBtn = $("[data-ghost-toggle]");
      ghostClearBtn = $("[data-ghost-clear]");
      ghostTabs = Array.from(shadow.querySelectorAll("[data-gtab]"));
      ghostTimerBtns = Array.from(shadow.querySelectorAll("[data-gtimer]"));
      ghostCurChannelBtn = $("[data-gch-cur]");

      ghostScrim.addEventListener(
        "wheel",
        (e) => {
          const overList =
            e.composedPath().includes(ghostList) && ghostList.scrollHeight > ghostList.clientHeight + 1;
          if (!overList) e.preventDefault();
        },
        { passive: false }
      );

      for (const tabBtn of ghostTabs) {
        tabBtn.addEventListener("click", () => {
          ghostTab = tabBtn.dataset.gtab;
          clearArmed = false;
          drawGhostHistory();
        });
      }

      for (const tBtn of ghostTimerBtns) {
        tBtn.addEventListener("click", () => {
          if (deps.startTimedGhost) {
            deps.startTimedGhost(Number(tBtn.dataset.gtimer));
          }
          drawGhostHistory();
        });
      }

      ghostCurChannelBtn.addEventListener("click", async () => {
        if (deps.toggleCurrentGhostChannel) {
          ghostChannelEntries = await deps.toggleCurrentGhostChannel();
          drawGhostHistory();
        }
      });

      ghostInput.addEventListener("input", () => drawGhostHistory());
      ghostInput.addEventListener("keydown", (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          closeGhostHistory();
        }
      });

      ghostScrim.addEventListener("mousedown", (e) => {
        if (e.target === ghostScrim) closeGhostHistory();
      });

      ghostList.addEventListener("click", async (e) => {
        const delChBtn = e.target.closest("[data-gch-del]");
        if (delChBtn) {
          e.stopPropagation();
          if (deps.removeGhostChannel) {
            ghostChannelEntries = await deps.removeGhostChannel(delChBtn.dataset.gchDel);
          }
          drawGhostHistory();
          return;
        }
        const navChRow = e.target.closest("[data-gch-nav]");
        if (navChRow) {
          const handle = navChRow.dataset.gchNav;
          if (handle && handle.startsWith("@")) {
            closeGhostHistory();
            deps.navigate(`/${handle}`);
          }
          return;
        }
        const delBtn = e.target.closest("[data-ghost-del]");
        if (delBtn) {
          e.stopPropagation();
          const vid = delBtn.dataset.ghostDel;
          if (deps.removeGhostHistory) {
            ghostHistoryEntries = await deps.removeGhostHistory(vid);
          }
          drawGhostHistory();
          return;
        }
        const row = e.target.closest("[data-ghost-vid]");
        if (!row) return;
        const vid = row.dataset.ghostVid;
        const sec = Number(row.dataset.ghostPos) || 0;
        closeGhostHistory();
        if (deps.playVideoInGhost) {
          deps.playVideoInGhost(vid, sec);
        } else {
          const url = sec >= 5 ? `/watch?v=${vid}&t=${sec}s` : `/watch?v=${vid}`;
          deps.navigate(url);
        }
      });

      ghostToggleBtn.addEventListener("click", () => {
        if (deps.toggleGhostMode) deps.toggleGhostMode();
        drawGhostHistory();
      });

      ghostClearBtn.addEventListener("click", async () => {
        if (!clearArmed) {
          clearArmed = true;
          drawGhostHistory();
          return;
        }
        clearArmed = false;
        if (deps.clearGhostHistory) {
          ghostHistoryEntries = await deps.clearGhostHistory();
        } else {
          ghostHistoryEntries = [];
        }
        drawGhostHistory();
        toast("ghost history cleared");
      });
    }

    async function openGhostHistory() {
      close();
      ensureGhostModal();
      clearArmed = false;
      ghostInput.value = "";
      ghostScrim.hidden = false;
      if (deps.loadGhostHistory) {
        ghostHistoryEntries = await deps.loadGhostHistory();
      }
      if (deps.loadGhostChannels) {
        ghostChannelEntries = await deps.loadGhostChannels();
      }
      drawGhostHistory();
      requestAnimationFrame(() => ghostInput.focus());
    }

    function closeGhostHistory() {
      if (!ghostScrim) return;
      ghostScrim.hidden = true;
      clearArmed = false;
      ghostInput.blur();
      ghostHistoryEntries = [];
      ghostChannelEntries = [];
      ghostList.innerHTML = "";
    }

    let lastGhostBadgeText = "";
    let lastClassBadgeText = "";
    let lastGhostShown = false;
    let lastClassShown = false;

    function drawModeBadges(status) {
      const s = deps.getSettings();
      const show = Boolean(s.enabled && s.ghostIndicator);
      const st = status || (deps.getModeStatus && deps.getModeStatus()) || {};

      const showGhost = Boolean(show && st.ghostActive);
      const showClass = Boolean(show && st.classActive);

      if (showGhost !== lastGhostShown) {
        lastGhostShown = showGhost;
        ghostBadge.hidden = !showGhost;
      }
      if (showClass !== lastClassShown) {
        lastClassShown = showClass;
        classBadge.hidden = !showClass;
      }
      const hideWrap = !showGhost && !showClass;
      if (modeBadges.hidden !== hideWrap) {
        modeBadges.hidden = hideWrap;
      }

      if (showGhost) {
        const suffix =
          st.ghostRemainingMin > 0
            ? ` · ${st.ghostRemainingMin}m`
            : st.ghostReason && st.ghostReason !== "session"
            ? ` · ${st.ghostReason}`
            : "";
        const nextText = `ghost${suffix}`;
        if (nextText !== lastGhostBadgeText) {
          lastGhostBadgeText = nextText;
          ghostBadge.textContent = nextText;
          ghostBadge.title = "Ghost mode active — click for private history";
        }
      }

      if (showClass) {
        const parts = ["class"];
        if (st.classLocked) {
          parts.push(st.classProgressPct > 0 ? `${st.classProgressPct}%` : "locked");
        }
        if (st.classRemainingMin > 0) {
          parts.push(`${st.classRemainingMin}m`);
        }
        if (st.classSkipQuotaEnabled && typeof st.classSkipsLeft === "number") {
          parts.push(`${st.classSkipsLeft} ${st.classSkipsLeft === 1 ? "skip" : "skips"}`);
        }
        const nextText = parts.join(" · ");
        if (nextText !== lastClassBadgeText) {
          lastClassBadgeText = nextText;
          classBadge.textContent = nextText;
          classBadge.title = "Class mode active — click for panel";
        }
      }
    }

    // ---------- Interactive Class Mode Panel & Hold-3s Emergency Unlock ----------
    let holdAnimFrame = 0;
    let holdStartMs = 0;
    const HOLD_UNLOCK_MS = 3000;

    function cancelHoldUnlock() {
      if (holdAnimFrame) {
        cancelAnimationFrame(holdAnimFrame);
        holdAnimFrame = 0;
      }
      holdStartMs = 0;
      if (classHoldFill) classHoldFill.style.width = "0%";
    }

    function beginHoldUnlock() {
      if (holdAnimFrame || !classHoldFill) return;
      holdStartMs = performance.now();
      const tick = (now) => {
        const pct = Math.min(100, ((now - holdStartMs) / HOLD_UNLOCK_MS) * 100);
        classHoldFill.style.width = `${pct}%`;
        if (pct >= 100) {
          cancelHoldUnlock();
          closeClassPanel();
          if (deps.forceUnlockClass) deps.forceUnlockClass();
          return;
        }
        holdAnimFrame = requestAnimationFrame(tick);
      };
      holdAnimFrame = requestAnimationFrame(tick);
    }

    function ensureClassModal() {
      if (classScrim) return;
      const tpl = document.createElement("template");
      tpl.innerHTML = `<div class="class-scrim" hidden>
        <div class="pal class-pal" role="dialog" aria-label="class mode status">
          <div class="bar class-bar">
            <kbd>class</kbd>
            <span class="class-head-title">study focus mode</span>
            <span class="esc class-close">esc</span>
          </div>
          <div class="class-body">
            <div class="class-stat-row">
              <span class="class-stat-label">status</span>
              <span class="class-stat-val" data-cm-status>ready</span>
            </div>
            <div class="class-progress-wrap" data-cm-progress-wrap hidden>
              <span class="class-progress-bar"><i data-cm-progress-fill></i></span>
              <span class="class-progress-pct" data-cm-progress-pct>0%</span>
            </div>
            <div class="class-stat-row">
              <span class="class-stat-label">forward skips</span>
              <span class="class-stat-val" data-cm-skips>—</span>
            </div>
            <div class="class-stat-row">
              <span class="class-stat-label">speed cap</span>
              <span class="class-stat-val" data-cm-speed>—</span>
            </div>
            <div class="class-stat-row">
              <span class="class-stat-label">study timer</span>
              <span class="ghost-timers">
                <button type="button" class="tchip" data-cm-timer="25">25m</button>
                <button type="button" class="tchip" data-cm-timer="45">45m</button>
                <button type="button" class="tchip" data-cm-timer="60">60m</button>
              </span>
            </div>
          </div>
          <div class="ghost-foot">
            <button type="button" class="hold-btn" data-cm-hold-unlock hidden>
              <i class="hold-fill"></i>
              <span>hold 3s for emergency unlock</span>
            </button>
            <button type="button" class="foot-link" data-cm-exit hidden>turn class mode off</button>
            <span class="class-foot-hint">alt+shift+c</span>
          </div>
        </div>
      </div>`;
      shadow.append(tpl.content);

      classScrim = $(".class-scrim");
      classStatusVal = $("[data-cm-status]");
      classProgWrap = $("[data-cm-progress-wrap]");
      classProgFill = $("[data-cm-progress-fill]");
      classProgPct = $("[data-cm-progress-pct]");
      classSkipsVal = $("[data-cm-skips]");
      classSpeedVal = $("[data-cm-speed]");
      classTimerBtns = Array.from(shadow.querySelectorAll("[data-cm-timer]"));
      classHoldBtn = $("[data-cm-hold-unlock]");
      classHoldFill = $(".hold-fill");
      classExitBtn = $("[data-cm-exit]");
      const classCloseBtn = $(".class-close");

      classCloseBtn.addEventListener("click", closeClassPanel);
      classScrim.addEventListener("mousedown", (e) => {
        if (e.target === classScrim) closeClassPanel();
      });

      for (const btn of classTimerBtns) {
        btn.addEventListener("click", () => {
          if (deps.startTimedClass) deps.startTimedClass(Number(btn.dataset.cmTimer));
          drawClassPanel();
        });
      }

      classExitBtn.addEventListener("click", () => {
        closeClassPanel();
        if (deps.toggleClassMode) deps.toggleClassMode();
      });

      classHoldBtn.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        beginHoldUnlock();
      });
      classHoldBtn.addEventListener("pointerup", cancelHoldUnlock);
      classHoldBtn.addEventListener("pointerleave", cancelHoldUnlock);
      classHoldBtn.addEventListener("pointercancel", cancelHoldUnlock);
    }

    function drawClassPanel() {
      if (!classScrim) return;
      const s = deps.getSettings();
      const st = (deps.getModeStatus && deps.getModeStatus()) || {};
      const modesApi = root.YTDeclutter && root.YTDeclutter.modes;

      const statusText = st.classLocked
        ? st.classSingleVideo
          ? "locked (single video)"
          : st.classPlaylistId
          ? "locked (playlist course)"
          : "locked until finished"
        : st.classRemainingMin > 0
        ? `active · ${st.classRemainingMin}m left`
        : "active · ready";
      classStatusVal.textContent = statusText;

      if (st.classLocked && st.classProgressPct > 0) {
        classProgWrap.hidden = false;
        classProgFill.style.width = `${st.classProgressPct}%`;
        classProgPct.textContent = `${st.classProgressPct}%`;
      } else {
        classProgWrap.hidden = true;
      }

      if (s.classModeSkipQuota) {
        const resetSuffix =
          st.classNextResetMs > 0 && modesApi
            ? ` (resets in ${modesApi.formatCountdown(st.classNextResetMs)})`
            : "";
        classSkipsVal.textContent = `${st.classSkipsLeft}/${s.classModeMaxSkips} left${resetSuffix}`;
      } else {
        classSkipsVal.textContent = "unlimited";
      }

      classSpeedVal.textContent =
        s.classModeMaxSpeed === "unlimited" ? "unlimited" : `max ${s.classModeMaxSpeed}x`;

      for (const btn of classTimerBtns) {
        btn.classList.toggle("on", s.classMode && s.classModeTimer === btn.dataset.cmTimer && st.classRemainingMin > 0);
      }

      classHoldBtn.hidden = !st.classLocked;
      classExitBtn.hidden = Boolean(st.classLocked);
    }

    function openClassPanel() {
      close();
      closeGhostHistory();
      ensureClassModal();
      cancelHoldUnlock();
      classScrim.hidden = false;
      drawClassPanel();
    }

    function closeClassPanel() {
      cancelHoldUnlock();
      if (classScrim) classScrim.hidden = true;
    }

    // ---------- Video Completion Prompt Modal ----------
    let pendingNextPlaylistUrl = "";

    function ensureDoneModal() {
      if (doneScrim) return;
      const tpl = document.createElement("template");
      tpl.innerHTML = `<div class="done-scrim" hidden>
        <div class="pal done-pal" role="dialog" aria-label="video completed">
          <div class="bar class-bar">
            <kbd>done</kbd>
            <span class="class-head-title">video completed · class mode unlocked</span>
            <span class="esc done-close">esc</span>
          </div>
          <div class="done-actions">
            <button type="button" class="done-btn primary" data-done-next hidden>next in playlist →</button>
            <button type="button" class="done-btn" data-done-keep>keep class mode</button>
            <button type="button" class="done-btn" data-done-exit>exit class mode</button>
          </div>
        </div>
      </div>`;
      shadow.append(tpl.content);

      doneScrim = $(".done-scrim");
      doneNextBtn = $("[data-done-next]");
      const doneKeepBtn = $("[data-done-keep]");
      const doneExitBtn = $("[data-done-exit]");
      const doneCloseBtn = $(".done-close");

      doneCloseBtn.addEventListener("click", closeClassCompletePrompt);
      doneScrim.addEventListener("mousedown", (e) => {
        if (e.target === doneScrim) closeClassCompletePrompt();
      });
      doneKeepBtn.addEventListener("click", () => {
        closeClassCompletePrompt();
        toast("staying in class mode");
      });
      doneExitBtn.addEventListener("click", () => {
        closeClassCompletePrompt();
        if (deps.exitClassAfterComplete) deps.exitClassAfterComplete();
      });
      doneNextBtn.addEventListener("click", () => {
        const url = pendingNextPlaylistUrl;
        closeClassCompletePrompt();
        if (url) deps.navigate(url);
      });
    }

    function openClassCompletePrompt(opts = {}) {
      close();
      closeGhostHistory();
      closeClassPanel();
      ensureDoneModal();
      pendingNextPlaylistUrl = opts.nextPlaylistUrl || "";
      doneNextBtn.hidden = !pendingNextPlaylistUrl;
      doneScrim.hidden = false;
    }

    function closeClassCompletePrompt() {
      if (doneScrim) doneScrim.hidden = true;
      pendingNextPlaylistUrl = "";
    }

    ghostBadge.addEventListener("click", () => {
      void openGhostHistory();
    });

    classBadge.addEventListener("click", () => {
      openClassPanel();
    });

    // Global keyboard shortcuts:
    // ⌘K / Ctrl+K opens search modal; "/" opens it when sidebar search or word rail is active;
    // Alt+Shift+R toggles YT Declutter; Alt+Shift+G toggles Ghost Mode; Alt+Shift+C toggles Class Mode.
    window.addEventListener(
      "keydown",
      (e) => {
        const key = (e.key || "").toLowerCase();
        if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && key === "k") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (!scrim || scrim.hidden) open();
          else close();
          return;
        }
        if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && key === "r") {
          e.preventDefault();
          e.stopImmediatePropagation();
          deps.toggleEnabled();
          return;
        }
        if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && key === "g") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (deps.toggleGhostMode) deps.toggleGhostMode();
          return;
        }
        if (e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && key === "c") {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (deps.toggleClassMode) deps.toggleClassMode();
          return;
        }
        if (
          key === "/" &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !isEditing(e) &&
          deps.getSettings().enabled &&
          (deps.getSettings().sidebarMode === "rail" || deps.getSettings().searchInSidebar)
        ) {
          e.preventDefault();
          e.stopImmediatePropagation();
          open();
        }
      },
      true
    );

    // Hide word rail & badges during fullscreen playback, and clear left rail margin on <html>
    document.addEventListener("fullscreenchange", () => {
      const isFs = Boolean(document.fullscreenElement);
      host.toggleAttribute("data-fullscreen", isFs);
      if (document.documentElement) {
        document.documentElement.toggleAttribute("data-ytd-fullscreen", isFs);
      }
    });

    return {
      update() {
        drawRail();
        drawModeBadges();
        if (scrim && !scrim.hidden) drawList();
        if (ghostScrim && !ghostScrim.hidden) drawGhostHistory();
        if (classScrim && !classScrim.hidden) drawClassPanel();
      },
      updateBadges(status) {
        drawModeBadges(status);
        if (classScrim && !classScrim.hidden) drawClassPanel();
      },
      route() {
        drawRail();
        drawModeBadges();
      },
      open,
      close,
      openGhostHistory,
      openClassPanel,
      openClassCompletePrompt,
      toast,
    };
  }

  const STYLE = `
    :host { color-scheme: inherit; }
    * { box-sizing: border-box; }
    a { color: inherit; text-decoration: none; }
    kbd { font: inherit; color: var(--ytd-ink-3); }
    [hidden] { display: none !important; }
    :host([data-fullscreen]) .rail,
    :host([data-fullscreen]) .mode-badges { display: none !important; }

    /* ---------- Quiet Mode Status Badges (Ghost / Class) ---------- */
    .mode-badges {
      position: fixed;
      right: 18px;
      bottom: 18px;
      display: flex;
      gap: 6px;
      z-index: 10;
    }
    .badge {
      all: unset;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 5px 10px;
      border-radius: 999px;
      background: var(--ytd-surface, #151515);
      border: 1px solid var(--ytd-line-2, #333333);
      color: var(--ytd-ink-2);
      font: 500 11.5px/1 var(--ytd-sans);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.24);
      transition: color var(--ytd-fast) var(--ytd-ease), transform var(--ytd-fast) var(--ytd-ease);
    }
    .badge::before {
      content: "";
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: var(--ytd-ink);
    }
    .badge-class::before {
      background: var(--ytd-accent);
    }
    .badge:hover {
      color: var(--ytd-ink);
      transform: translateY(-1px);
    }

    /* ---------- Ghost History Modal ---------- */
    .ghost-scrim {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      background: color-mix(in srgb, var(--ytd-bg, #0d0d0d) 55%, transparent);
      backdrop-filter: blur(3px);
      -webkit-backdrop-filter: blur(3px);
      animation: fade-in 0.14s ease-out;
    }
    .ghost-pal .bar .ghost-input {
      all: unset;
      flex: 1;
      font: 400 16px/24px var(--ytd-sans);
      letter-spacing: -0.01em;
      color: var(--ytd-ink);
      caret-color: var(--ytd-accent);
    }
    .ghost-pal .bar .ghost-input::placeholder { color: var(--ytd-ink-3); }
    .ghost-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 8px 18px;
      border-bottom: 1px solid var(--ytd-line);
      flex-wrap: wrap;
    }
    .ghost-tabs,
    .ghost-timers {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .gtab,
    .tchip {
      all: unset;
      cursor: pointer;
      font: 400 11.5px/1 var(--ytd-sans);
      color: var(--ytd-ink-3);
      padding: 5px 8px;
      border-radius: 5px;
      transition: background-color 0.08s, color 0.08s;
    }
    .gtab:hover,
    .tchip:hover {
      color: var(--ytd-ink);
      background: var(--ytd-hover);
    }
    .gtab.on,
    .tchip.on {
      color: var(--ytd-ink);
      background: color-mix(in srgb, var(--ytd-ink) 12%, transparent);
      font-weight: 500;
    }
    .it.gh {
      min-height: 48px;
      padding: 8px 18px;
    }
    .it.gh:hover { background: var(--ytd-hover); }
    .gh-body {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
      flex: 1;
    }
    .gh-title {
      font-size: 13.5px;
      color: var(--ytd-ink);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .gh-sub {
      font-size: 11.5px;
      color: var(--ytd-ink-3);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .gh-bar {
      display: block;
      height: 2px;
      width: 100%;
      max-width: 160px;
      background: var(--ytd-line);
      border-radius: 2px;
      overflow: hidden;
      margin-top: 2px;
    }
    .gh-bar i {
      display: block;
      height: 100%;
      background: var(--ytd-ink-2);
    }
    .ghost-empty {
      padding: 28px 18px;
      text-align: center;
      font-size: 12.5px;
      color: var(--ytd-ink-3);
    }
    .ghost-foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 10px 18px;
      border-top: 1px solid var(--ytd-line);
      font: 400 11.5px/16px var(--ytd-sans);
      color: var(--ytd-ink-3);
    }
    .ghost-actions {
      display: flex;
      gap: 14px;
    }
    .foot-link {
      all: unset;
      cursor: pointer;
      color: var(--ytd-ink-2);
      transition: color 0.08s;
    }
    .foot-link:hover { color: var(--ytd-ink); }

    /* ---------- Class Mode Panel & Completion Prompt ---------- */
    .class-scrim,
    .done-scrim {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      background: color-mix(in srgb, var(--ytd-bg, #0d0d0d) 55%, transparent);
      backdrop-filter: blur(3px);
      -webkit-backdrop-filter: blur(3px);
      animation: fade-in 0.14s ease-out;
    }
    .class-pal,
    .done-pal {
      width: min(440px, calc(100vw - 32px));
    }
    .class-bar {
      justify-content: space-between;
    }
    .class-head-title {
      flex: 1;
      font-size: 14px;
      font-weight: 500;
      color: var(--ytd-ink);
    }
    .class-close,
    .done-close {
      cursor: pointer;
    }
    .class-body {
      padding: 12px 18px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .class-stat-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      font-size: 13px;
    }
    .class-stat-label { color: var(--ytd-ink-3); }
    .class-stat-val { color: var(--ytd-ink); font-weight: 500; text-align: right; }
    .class-progress-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .class-progress-bar {
      flex: 1;
      height: 3px;
      border-radius: 3px;
      background: var(--ytd-line);
      overflow: hidden;
    }
    .class-progress-bar i {
      display: block;
      height: 100%;
      width: 0%;
      background: var(--ytd-accent);
      transition: width 0.2s ease;
    }
    .class-progress-pct {
      font-size: 11.5px;
      color: var(--ytd-ink-2);
      font-variant-numeric: tabular-nums;
    }
    .hold-btn {
      all: unset;
      position: relative;
      overflow: hidden;
      cursor: pointer;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid var(--ytd-line-2);
      color: var(--ytd-ink-2);
      font-size: 11.5px;
      user-select: none;
    }
    .hold-btn span {
      position: relative;
      z-index: 1;
    }
    .hold-fill {
      position: absolute;
      inset: 0 auto 0 0;
      width: 0%;
      background: color-mix(in srgb, var(--ytd-accent) 28%, transparent);
      pointer-events: none;
    }
    .done-actions {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 16px 18px;
    }
    .done-btn {
      all: unset;
      cursor: pointer;
      padding: 8px 12px;
      border-radius: 6px;
      border: 1px solid var(--ytd-line-2);
      color: var(--ytd-ink-2);
      font-size: 12.5px;
      transition: background-color 0.08s, color 0.08s;
    }
    .done-btn:hover {
      background: var(--ytd-hover);
      color: var(--ytd-ink);
    }
    .done-btn.primary {
      background: var(--ytd-ink);
      color: var(--ytd-bg);
      border-color: transparent;
      font-weight: 500;
    }

    /* ---------- Word Rail (x-minimal style) ---------- */
    .rail {
      position: fixed;
      top: calc(var(--ytd-sidebar-top, 56px) + 18px);
      left: 24px;
      width: 136px;
      display: flex;
      flex-direction: column;
      font: 400 13.5px/30px var(--ytd-sans);
      color: var(--ytd-ink-2);
      -webkit-font-smoothing: antialiased;
      user-select: none;
    }
    .rail.mono { font-family: var(--ytd-mono); font-size: 12.5px; }
    .rail.compact { line-height: 24px; }
    @media (max-width: 999px) { .rail { display: none !important; } }

    .rail a {
      position: relative;
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      padding: 0 6px;
      border-radius: 6px;
      transition: color var(--ytd-fast) var(--ytd-ease), background-color var(--ytd-fast) var(--ytd-ease);
    }
    .rail.centered a {
      justify-content: center;
      gap: 8px;
      text-align: center;
    }
    .rail.centered a kbd { display: none; }
    .rail a:hover,
    .rail a.on {
      color: var(--ytd-ink);
    }
    .rail a.on {
      font-weight: 500;
    }
    .rail[data-active="dot"] a.on span::before {
      content: "";
      display: inline-block;
      width: 4.5px;
      height: 4.5px;
      border-radius: 50%;
      background: var(--ytd-ink);
      margin-right: 8px;
      vertical-align: middle;
      transform: translateY(-1px);
    }
    .rail[data-active="bar"] a.on::before {
      content: "";
      position: absolute;
      left: 0;
      top: 22%;
      bottom: 22%;
      width: 2px;
      border-radius: 2px;
      background: var(--ytd-ink);
    }
    .rail[data-active="pill"] a.on {
      background: var(--ytd-hover);
    }
    .rail .gap { height: 18px; }
    .rail kbd { font-size: 11.5px; color: var(--ytd-ink-3); }

    /* ---------- Toast ---------- */
    .toast {
      position: fixed;
      left: 50%;
      bottom: 28px;
      transform: translateX(-50%);
      padding: 10px 16px;
      border-radius: 999px;
      background: var(--ytd-surface, #151515);
      border: 1px solid var(--ytd-line-2, #333333);
      color: var(--ytd-ink, #ecebe8);
      font: 400 13px/16px var(--ytd-sans);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.32);
      animation: rise-t 0.2s var(--ytd-ease);
    }
    .toast button {
      all: unset;
      cursor: pointer;
      color: var(--ytd-ink);
      text-decoration: underline;
      text-underline-offset: 3px;
      text-decoration-color: var(--ytd-line-2);
    }
    @keyframes rise-t {
      from { opacity: 0; transform: translate(-50%, 8px); }
    }

    /* ---------- Pure x-minimal Search Modal ---------- */
    .scrim {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      background: color-mix(in srgb, var(--ytd-bg, #0d0d0d) 55%, transparent);
      backdrop-filter: blur(3px);
      -webkit-backdrop-filter: blur(3px);
      animation: fade-in 0.14s ease-out;
    }
    .pal {
      position: absolute;
      left: 50%;
      top: 12vh;
      width: min(600px, calc(100vw - 32px));
      transform: translateX(-50%);
      background: var(--ytd-glass, #151515);
      color: var(--ytd-ink, #ecebe8);
      backdrop-filter: var(--ytd-glass-filter);
      -webkit-backdrop-filter: var(--ytd-glass-filter);
      border-radius: 12px;
      box-shadow: var(--ytd-glass-edge), var(--ytd-shadow);
      overflow: hidden;
      font: 400 14px/20px var(--ytd-sans);
      -webkit-font-smoothing: antialiased;
      animation: rise 0.18s var(--ytd-ease);
    }

    .bar {
      display: flex;
      align-items: center;
      gap: 12px;
      height: 56px;
      padding: 0 18px;
      border-bottom: 1px solid var(--ytd-line);
    }
    .bar kbd,
    .bar .esc {
      font: 400 11px/1 var(--ytd-sans);
      color: var(--ytd-ink-3);
    }
    .bar kbd {
      border: 1px solid var(--ytd-line-2);
      border-radius: 3px;
      padding: 4px 6px;
    }
    .bar .pal-input {
      all: unset;
      flex: 1;
      font: 400 17px/24px var(--ytd-sans);
      letter-spacing: -0.01em;
      color: var(--ytd-ink);
      caret-color: var(--ytd-accent);
    }
    .bar .pal-input::placeholder { color: var(--ytd-ink-3); }

    .list {
      max-height: min(60vh, 480px);
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 4px 0 6px;
      scrollbar-width: thin;
      scrollbar-color: var(--ytd-line-2) transparent;
      scrollbar-gutter: stable;
    }
    .g {
      padding: 12px 18px 4px;
      font: 400 12px/16px var(--ytd-sans);
      color: var(--ytd-ink-3);
    }
    .it {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 14px;
      min-height: 38px;
      padding: 0 18px;
      cursor: pointer;
      transition: background-color 0.06s;
    }
    .it.sel { background: var(--ytd-hover); }
    .it.ch {
      justify-content: flex-start;
      gap: 10px;
    }
    .it.ch .hint {
      margin-inline-start: auto;
      flex: none;
    }

    .av {
      flex: none;
      width: 24px;
      height: 24px;
      border-radius: 50%;
      background: var(--ytd-surface-2, var(--ytd-hover));
      object-fit: cover;
    }
    .who {
      display: flex;
      align-items: baseline;
      gap: 6px;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
    }
    .who b {
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .who > span {
      color: var(--ytd-ink-3);
      font-size: 12.5px;
      flex: none;
    }

    .lab {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .right {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: none;
    }
    .rm {
      all: unset;
      cursor: pointer;
      color: var(--ytd-ink-3);
      font-size: 14px;
      line-height: 1;
      padding: 2px 4px;
      opacity: 0;
      transition: opacity 0.08s, color 0.08s;
    }
    .it.sel .rm,
    .it:hover .rm { opacity: 1; }
    .rm:hover { color: var(--ytd-ink); }

    .hint {
      font: 400 12.5px/1 var(--ytd-sans);
      color: var(--ytd-ink-3);
      transition: color 0.06s;
    }
    .it.sel .hint { color: var(--ytd-ink-2); }
    .hint::after {
      content: "↵";
      margin-inline-start: 10px;
      color: transparent;
    }
    .it.sel .hint::after { color: var(--ytd-ink-3); }

    .foot {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 10px;
      padding: 12px 18px 8px;
      border-top: 1px solid var(--ytd-line);
      font: 400 11.5px/16px var(--ytd-sans);
      color: var(--ytd-ink-3);
    }

    mark {
      background: none;
      color: inherit;
      text-decoration: underline;
      text-underline-offset: 3px;
      text-decoration-color: var(--ytd-ink-3);
    }

    @keyframes fade-in { from { opacity: 0; } }
    @keyframes rise { from { opacity: 0; transform: translate(-50%, 6px) scale(0.99); } }
    @media (prefers-reduced-motion: reduce) {
      .scrim, .pal, .toast { animation: none; }
    }
  `;

  const api = {
    NAV_ITEMS,
    matchCurrentNavPath,
    mountUi,
  };

  root.YTDeclutter = Object.assign(root.YTDeclutter || {}, { ui: api });

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
