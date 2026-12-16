(function initPopup(root) {
  "use strict";

  const settingsApi = root.YTDeclutter && root.YTDeclutter.settings;
  const modesApi = root.YTDeclutter && root.YTDeclutter.modes;
  if (!settingsApi) return;

  const { DEFAULT_SETTINGS, TUNE_SCHEMA, loadSettings, saveSettings } = settingsApi;

  const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.platform || "");
  const appEl = document.getElementById("app");
  const hintEl = document.getElementById("shortcut-hint");
  const masterSeg = document.getElementById("master-seg");
  const filterInput = document.getElementById("filter-input");
  const changedCountEl = document.getElementById("changed-count");
  const secsEl = document.getElementById("secs");
  const lockBannerEl = document.getElementById("lock-banner");
  const lockInfoEl = document.getElementById("lock-info");
  const holdUnlockBtn = document.getElementById("hold-unlock-btn");
  const holdUnlockFill = document.getElementById("hold-unlock-fill");
  const listEl = document.getElementById("list");
  const statusEl = document.getElementById("status");
  const resetAllBtn = document.getElementById("reset-all");

  if (hintEl) {
    hintEl.textContent = IS_MAC ? "⌘k" : "ctrl+k";
  }

  // Popup hides the duplicate "enabled" row because it sits in the header
  const POPUP_ITEMS = TUNE_SCHEMA.filter((item) => item.key !== "enabled");
  const SECTIONS = [...new Set(POPUP_ITEMS.map((item) => item.section))];

  let currentSettings = { ...DEFAULT_SETTINGS };
  let activeSection = "all";
  let armedReset = false;
  let statusTimer = 0;
  let activeClassLock = { locked: false, progressPct: 0, skipsLeft: 0 };

  function loadActiveClassLock() {
    if (!modesApi || typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      chrome.storage.local.get(modesApi.CLASS_STATE_STORAGE_KEY, (res) => {
        const raw = res && res[modesApi.CLASS_STATE_STORAGE_KEY];
        const engine = new modesApi.ClassModeEngine();
        if (typeof raw === "string" && raw) {
          engine.restoreState(raw, Date.now(), Number(currentSettings.classModeSkipWindow) || 10);
        }
        const locked = Boolean(
          currentSettings.enabled &&
            (currentSettings.classMode || engine.isSingleVideoActive()) &&
            currentSettings.classModeLockVideo &&
            engine.isLocked()
        );
        activeClassLock = {
          locked,
          progressPct: engine.getProgressPercent(),
          skipsLeft: engine.getRemainingSkips(
            Date.now(),
            Number(currentSettings.classModeMaxSkips) || 0,
            Number(currentSettings.classModeSkipWindow) || 10
          ),
        };
        resolve();
      });
    });
  }

  function renderLockBanner() {
    if (!lockBannerEl) return;
    lockBannerEl.hidden = !activeClassLock.locked;
    if (activeClassLock.locked && lockInfoEl) {
      const pct = activeClassLock.progressPct > 0 ? ` · ${activeClassLock.progressPct}%` : "";
      lockInfoEl.textContent = `class locked${pct}`;
    }
  }

  function esc(str) {
    return String(str || "").replace(/[&<>"]/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
    })[ch]);
  }

  function formatVal(val) {
    return typeof val === "boolean" ? (val ? "on" : "off") : String(val);
  }

  function parseOption(key, opt) {
    return typeof DEFAULT_SETTINGS[key] === "boolean" ? opt === "on" : opt;
  }

  function highlight(text, q) {
    if (!q) return esc(text);
    const idx = text.toLowerCase().indexOf(q);
    if (idx < 0) return esc(text);
    return `${esc(text.slice(0, idx))}<mark>${esc(text.slice(idx, idx + q.length))}</mark>${esc(text.slice(idx + q.length))}`;
  }

  function showStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = window.setTimeout(() => {
      statusEl.textContent = `${IS_MAC ? "⌥⇧r" : "alt+shift+r"} toggle on page`;
    }, 1400);
  }

  function countChanged() {
    return TUNE_SCHEMA.filter((item) => currentSettings[item.key] !== DEFAULT_SETTINGS[item.key]).length;
  }

  function renderHeaderAndFooter() {
    if (appEl) {
      appEl.classList.toggle("is-disabled", !currentSettings.enabled);
    }
    if (masterSeg) {
      for (const el of masterSeg.querySelectorAll("[data-master]")) {
        const isOn = el.dataset.master === (currentSettings.enabled ? "on" : "off");
        el.classList.toggle("on", isOn);
      }
    }

    const changed = countChanged();
    if (changedCountEl) {
      changedCountEl.textContent = changed ? `${changed} changed` : "";
    }
    if (resetAllBtn) {
      resetAllBtn.hidden = changed === 0;
      resetAllBtn.textContent = armedReset
        ? `reset ${changed} ${changed === 1 ? "setting" : "settings"}?`
        : "reset all";
    }
  }

  function renderSections() {
    if (!secsEl) return;
    const tabs = ["all", ...SECTIONS];
    secsEl.innerHTML = tabs
      .map((sec) => `<span data-sec="${esc(sec)}" class="${sec === activeSection ? "on" : ""}">${esc(sec)}</span>`)
      .join("");
  }

  function renderList() {
    if (!listEl) return;
    const q = (filterInput ? filterInput.value : "").trim().toLowerCase();

    const filtered = POPUP_ITEMS.filter((item) => {
      if (!q && activeSection !== "all" && item.section !== activeSection) {
        return false;
      }
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q) ||
        (item.note && item.note.toLowerCase().includes(q)) ||
        item.options.some((opt) => ((item.show && item.show[opt]) || opt).toLowerCase().includes(q))
      );
    });

    if (!filtered.length) {
      listEl.innerHTML = `<div class="empty">no settings match “${esc(q)}”</div>`;
      return;
    }

    let lastSec = "";
    listEl.innerHTML = filtered
      .map((item) => {
        const head =
          item.section !== lastSec ? `<div class="g">${esc(item.section)}</div>` : "";
        lastSec = item.section;

        const cur = formatVal(currentSettings[item.key]);
        const def = formatVal(DEFAULT_SETTINGS[item.key]);
        const changed = cur !== def;

        const isSidebarGranularMuted =
          item.section === "sidebar" &&
          item.key !== "sidebarMode" &&
          currentSettings.sidebarMode === "hidden";

        const isTopBarGranularMuted =
          item.section === "top bar" &&
          item.key !== "hideTopBar" &&
          item.key !== "searchInSidebar" &&
          Boolean(currentSettings.hideTopBar);

        const isWatchFocusMuted =
          Boolean(currentSettings.watchFocusMode) &&
          (item.key === "hideWatchRecommendations" ||
            item.key === "hideWatchComments" ||
            item.key === "hideWatchEndCards" ||
            item.key === "hideWatchLiveChat");

        const isClassSkipMuted =
          !currentSettings.classModeSkipQuota &&
          (item.key === "classModeMaxSkips" || item.key === "classModeSkipWindow");

        const isMuted =
          isSidebarGranularMuted || isTopBarGranularMuted || isWatchFocusMuted || isClassSkipMuted;

        const chips = item.options
          .map(
            (opt) =>
              `<span data-key="${esc(item.key)}" data-opt="${esc(opt)}" class="${opt === cur ? "on" : ""}">${esc(
                (item.show && item.show[opt]) || opt
              )}</span>`
          )
          .join("");

        return `${head}
          <div class="it${isMuted ? " is-muted" : ""}">
            <div class="lab">
              <span class="nm">
                <span>${highlight(item.label, q)}</span>
                ${changed ? '<i class="dot" aria-label="changed"></i>' : ""}
              </span>
              <small>${esc(item.note)}</small>
            </div>
            <div class="right">
              ${changed ? `<button type="button" class="rs" data-reset-key="${esc(item.key)}">reset</button>` : ""}
              <div class="seg">${chips}</div>
            </div>
          </div>`;
      })
      .join("");
  }

  function renderAll() {
    renderHeaderAndFooter();
    renderLockBanner();
    renderSections();
    renderList();
  }

  async function updateSetting(key, value) {
    // Prevent accidental 1-click bypass of an active Class Mode video lock
    if (
      activeClassLock.locked &&
      ((key === "classMode" && value === false) ||
        (key === "classModeLockVideo" && value === false) ||
        (key === "enabled" && value === false))
    ) {
      showStatus("locked — hold 3s above to emergency unlock");
      return;
    }
    armedReset = false;
    currentSettings = { ...currentSettings, [key]: value };
    renderAll();
    await saveSettings(currentSettings);
    showStatus("saved");
  }

  // Hold-3s deliberate friction emergency unlock in popup
  let holdFrame = 0;
  let holdStart = 0;
  function cancelPopupHold() {
    if (holdFrame) {
      cancelAnimationFrame(holdFrame);
      holdFrame = 0;
    }
    holdStart = 0;
    if (holdUnlockFill) holdUnlockFill.style.width = "0%";
  }

  async function completeEmergencyUnlock() {
    cancelPopupHold();
    activeClassLock = { locked: false, progressPct: 0, skipsLeft: 0 };
    if (modesApi && typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set({
        [modesApi.CLASS_STATE_STORAGE_KEY]: "",
        [modesApi.CLASS_TIMER_STORAGE_KEY]: 0,
      });
    }
    currentSettings = { ...currentSettings, classMode: false };
    renderAll();
    await saveSettings(currentSettings);
    showStatus("class mode unlocked");
  }

  if (holdUnlockBtn) {
    holdUnlockBtn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (holdFrame) return;
      holdStart = performance.now();
      const step = (now) => {
        const pct = Math.min(100, ((now - holdStart) / 3000) * 100);
        if (holdUnlockFill) holdUnlockFill.style.width = `${pct}%`;
        if (pct >= 100) {
          void completeEmergencyUnlock();
          return;
        }
        holdFrame = requestAnimationFrame(step);
      };
      holdFrame = requestAnimationFrame(step);
    });
    holdUnlockBtn.addEventListener("pointerup", cancelPopupHold);
    holdUnlockBtn.addEventListener("pointerleave", cancelPopupHold);
    holdUnlockBtn.addEventListener("pointercancel", cancelPopupHold);
  }

  if (masterSeg) {
    masterSeg.addEventListener("click", (e) => {
      const target = e.target.closest("[data-master]");
      if (!target) return;
      void updateSetting("enabled", target.dataset.master === "on");
    });
  }

  if (secsEl) {
    secsEl.addEventListener("click", (e) => {
      const target = e.target.closest("[data-sec]");
      if (!target) return;
      activeSection = target.dataset.sec;
      renderSections();
      renderList();
      if (listEl) listEl.scrollTop = 0;
    });
  }

  if (filterInput) {
    filterInput.addEventListener("input", () => {
      renderList();
    });
  }

  if (listEl) {
    listEl.addEventListener("click", (e) => {
      const resetEl = e.target.closest("[data-reset-key]");
      if (resetEl) {
        const key = resetEl.dataset.resetKey;
        void updateSetting(key, DEFAULT_SETTINGS[key]);
        return;
      }
      const optEl = e.target.closest("[data-opt]");
      if (!optEl) return;
      const key = optEl.dataset.key;
      const opt = optEl.dataset.opt;
      if (!key || !opt) return;
      void updateSetting(key, parseOption(key, opt));
    });
  }

  if (resetAllBtn) {
    resetAllBtn.addEventListener("click", async () => {
      if (!armedReset) {
        armedReset = true;
        renderHeaderAndFooter();
        return;
      }
      armedReset = false;
      currentSettings = { ...DEFAULT_SETTINGS };
      renderAll();
      await saveSettings(DEFAULT_SETTINGS);
      showStatus("defaults restored");
    });
  }

  loadSettings().then(async (loaded) => {
    currentSettings = { ...loaded };
    await loadActiveClassLock();
    renderAll();
  });
})(typeof globalThis !== "undefined" ? globalThis : window);
