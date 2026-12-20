"use strict";

/*
 * core.js - platform layer shared by every screen.
 *
 *   - the Telegram WebApp handle and what it is allowed to do (sendData)
 *   - clipboard / confirm / copy helpers
 *   - the "saved" panel that hands an update to the bot
 *   - the pending queues (a change saved while the app could not send)
 *   - formatting helpers used by more than one screen
 *
 * Exposes: window.AppCore
 */
(function () {

  const tg = window.Telegram?.WebApp;

  // One change (a record/event + its header + a note) must fit in a single
  // Telegram message, so a change that would not is refused rather than
  // silently lost.
  const MAX_PAYLOAD = 4000;

  /** Ask the shell to recompute which navigation arrows are visible. */
  function notifyLayout() {
    if (window.AppShell) window.AppShell.updateArrows();
  }

  // --- Formatting helpers --------------------------------------------------

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]));
  }

  function highlight(text, q) {
    const esc = escapeHtml(text);
    if (!q) return esc;
    const escQ = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return esc.replace(new RegExp("(" + escQ + ")", "ig"), "<mark>$1</mark>");
  }

  function truncate(s, n) {
    s = String(s || "");
    return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
  }

  function firstLetter(name) {
    const ch = String(name || "").trim().charAt(0).toUpperCase();
    return /[A-Z]/.test(ch) ? ch : "#";
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  function pad4(n) {
    return String(n).padStart(4, "0");
  }

  // Compact "YYYY-MM-DD HH:MM" stamp so the cache line stays on one row.
  function fmtStamp(ms) {
    const n = Number(ms);
    if (!n) return "";
    const d = new Date(n);
    const p = (x) => String(x).padStart(2, "0");
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
      " " + p(d.getHours()) + ":" + p(d.getMinutes());
  }

  // --- Telegram capabilities -----------------------------------------------

  /** The SDK exposes sendData() at all (true even where it cannot be delivered). */
  function hasSendData() {
    return !!(tg && typeof tg.sendData === "function");
  }

  // Telegram.WebApp.sendData() is only delivered when the Mini App was launched
  // from a reply-keyboard button (those launches carry an empty initData and no
  // query_id); inline-button, menu-button and browser launches cannot send.
  function canSendData() {
    return hasSendData()
      && tg.platform && tg.platform !== "unknown"
      && !(tg.initData && tg.initData.length)
      && !(tg.initDataUnsafe && tg.initDataUnsafe.query_id);
  }

  function sendToBot(cmd) {
    try {
      tg.sendData(cmd); // service message the bot stores; closes the Mini App
      return true;
    } catch (e) {
      return false;
    }
  }

  // --- Per-user storage namespace -----------------------------------------
  // localStorage is per-origin, and one browser profile can be shared by
  // several Telegram accounts (e.g. Telegram Web). Prefix every cached blob
  // and pending queue with the Telegram user id so accounts never see or
  // apply each other's data. "anon" is the fallback outside Telegram.

  function storageKey(name) {
    const user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
    const id = user && user.id != null ? String(user.id) : "anon";
    return "botwheel-" + id + "-" + name;
  }

  // Remove the old un-namespaced keys of earlier builds (the events blob was
  // plaintext, so leaving it behind would leak it to the next account).
  const LEGACY_STORAGE_KEYS = [
    "botwheel-vault-blob", "botwheel-vault-checksum", "botwheel-vault-version",
    "botwheel-vault-bot-timestamp", "botwheel-vault-saved-at", "botwheel-vault-pending",
    "botwheel-events-blob", "botwheel-events-revision", "botwheel-events-stamp",
    "botwheel-events-saved-at", "botwheel-events-pending",
  ];

  function cleanupLegacyStorage() {
    LEGACY_STORAGE_KEYS.forEach((k) => {
      try { localStorage.removeItem(k); } catch (e) {}
    });
  }

  /** Ask the user to confirm; prefer Telegram's native dialog when available. */
  function confirmDialog(message) {
    return new Promise((resolve) => {
      if (tg && typeof tg.showConfirm === "function") {
        try {
          tg.showConfirm(message, (ok) => resolve(!!ok));
          return;
        } catch (e) {
          // fall through to window.confirm
        }
      }
      resolve(window.confirm(message));
    });
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return;
      } catch (e) {
        // fall through to the legacy fallback
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
    } finally {
      document.body.removeChild(ta);
    }
  }

  // --- Pending queues ------------------------------------------------------
  // sendData() is only delivered when the Mini App was opened from the keyboard
  // button. So a change saved from an inline/menu launch is queued here and
  // pushed automatically the next time the app is opened that way. The vault
  // queue goes first; the events queue (separate database) is tried next.

  const PENDING_KEY = "vault-pending";

  function readPending() {
    try { return localStorage.getItem(storageKey(PENDING_KEY)) || ""; } catch (e) { return ""; }
  }

  function setPending(payload) {
    try { localStorage.setItem(storageKey(PENDING_KEY), payload); } catch (e) {}
  }

  function clearPending() {
    try { localStorage.removeItem(storageKey(PENDING_KEY)); } catch (e) {}
  }

  // "vault" (VUP1, encrypted credentials) or "events" (EVU1, separate database).
  function clearPendingFor(kind) {
    if (kind === "events") window.EventsCore.clearPending();
    else clearPending();
  }

  function setPendingFor(kind, payload) {
    if (kind === "events") window.EventsCore.setPending(payload);
    else setPending(payload);
  }

  function flushPending() {
    if (!canSendData()) return false;
    const pending = readPending();
    if (pending) {
      try {
        tg.sendData(pending);
        clearPending();
        return true;
      } catch (e) {
        // fall through to the events queue
      }
    }
    const pendingEvents = window.EventsCore && window.EventsCore.readPending();
    if (pendingEvents) {
      try {
        tg.sendData(pendingEvents);
        window.EventsCore.clearPending();
        return true;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  // --- Save panel ----------------------------------------------------------
  // Shown when the change could not be handed to the bot automatically: the
  // user sends it by tap or copies it into the chat by hand.

  const saveScreen = document.getElementById("save-screen");
  const saveBack = document.getElementById("save-back");
  const saveCommand = document.getElementById("save-command");
  const saveCopy = document.getElementById("save-copy");
  const saveSend = document.getElementById("save-send");
  const saveHint = document.getElementById("save-hint");
  const saveTitleEl = document.getElementById("save-title");
  const saveNoteEl = document.getElementById("save-note");

  let saveKind = "vault";

  function saveCopyLabel(kind) {
    return kind === "events" ? "Copy update" : "Copy command";
  }

  function renderSavePanel(cmd, kind) {
    saveKind = kind || "vault";
    const isEvents = saveKind === "events";
    const canAuto = canSendData();
    saveCommand.value = cmd;
    saveSend.hidden = !canAuto;
    saveCopy.classList.toggle("button-secondary", canAuto);
    saveCopy.textContent = saveCopyLabel(saveKind);
    if (saveTitleEl) saveTitleEl.textContent = isEvents ? "Events updated" : "Vault updated";
    if (saveNoteEl) {
      saveNoteEl.textContent = isEvents
        ? "The events file is a separate, unencrypted database \u2014 only the bot stores it."
        : "The bot only stores the encrypted records \u2014 your password never leaves this device.";
    }
    saveHint.textContent = canAuto
      ? (isEvents
        ? "Tap \u201CSend to bot\u201D to store this event, or copy the update and paste it into the chat."
        : "Tap \u201CSend to bot\u201D to store this change, or copy it and paste it into the chat.")
      : (isEvents
        ? "Saved in this browser \u2014 not stored on the bot yet. Copy the update and paste it into the chat, or reopen the events file from the bot to send it automatically."
        : "Saved in this browser \u2014 not stored on the bot yet. Telegram only delivers the change when the Mini App is opened from the keyboard button in the chat, so tap \u201CCopy command\u201D and paste it there, or reopen the vault from that keyboard button to send it automatically.");
    saveScreen.hidden = false;
    notifyLayout();
    copyText(cmd).then(() => {
      saveCopy.textContent = "Copied!";
      setTimeout(() => { saveCopy.textContent = saveCopyLabel(saveKind); }, 1500);
    }).catch(() => {});
  }

  // The bot's reply carries the change note, and the payload is exactly what the
  // bot expects - the optional "note:" line is already part of it.
  function showSavePanel(payload, kind) {
    saveKind = kind || "vault";
    if (canSendData() && sendToBot(payload)) {
      clearPendingFor(saveKind);
      // sendData closes the Mini App. If the client ignored it, fall back to the
      // manual panel a moment later.
      setTimeout(() => {
        if (saveScreen.hidden) renderSavePanel(payload, saveKind);
      }, 1000);
      return;
    }
    setPendingFor(saveKind, payload);
    renderSavePanel(payload, saveKind);
  }

  function wireSavePanel() {
    saveBack.addEventListener("click", () => {
      saveScreen.hidden = true;
      notifyLayout();
    });

    saveCopy.addEventListener("click", async () => {
      clearPendingFor(saveKind); // taking the manual route - don't auto-send later
      await copyText(saveCommand.value);
      saveCopy.textContent = "Copied!";
      setTimeout(() => { saveCopy.textContent = saveCopyLabel(saveKind); }, 1500);
    });

    saveSend.addEventListener("click", () => {
      if (!canSendData()) return;
      try {
        tg.sendData(saveCommand.value);
      } catch (e) {
        saveHint.textContent = "This client refused the automatic send \u2014 copy the command and paste it into the chat instead.";
        return;
      }
      clearPendingFor(saveKind);
      saveSend.textContent = "Sent!";
      // sendData closes the Mini App. If it is still open a moment later the client
      // almost certainly ignored it (e.g. inline/menu-button launch).
      setTimeout(() => {
        saveSend.textContent = "Send to bot";
        if (document.visibilityState === "visible") {
          saveHint.textContent = saveKind === "events"
            ? "The client didn\u2019t hand the update to the bot. Copy the update and paste it into the chat instead."
            : "The client didn\u2019t hand the update to the bot. Open the vault from the keyboard button in the chat, or copy the command and paste it into the chat.";
        }
      }, 1200);
    });
  }

  window.AppCore = {
    tg,
    MAX_PAYLOAD,
    escapeHtml,
    highlight,
    truncate,
    firstLetter,
    pad2,
    pad4,
    fmtStamp,
    canSendData,
    sendToBot,
    confirmDialog,
    copyText,
    flushPending,
    showSavePanel,
    wireSavePanel,
    storageKey,
    cleanupLegacyStorage,
  };
})();
