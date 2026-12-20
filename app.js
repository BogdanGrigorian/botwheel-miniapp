"use strict";

/*
 * app.js - bootstrap. Loaded last: it reads its own build version, sets the
 * Telegram WebApp up, then starts the screens (core / shell / vault /
 * events-ui are separate files loaded before this one).
 */

// The cache-busting version of this very script (index.html loads
// "app.js?v=N"), shown on the lock screen so it is obvious which build runs.
const APP_VERSION = (function () {
  const src = (document.currentScript && document.currentScript.src) || "";
  const match = src.match(/[?&]v=([^&]+)/);
  return match ? match[1] : "";
})();

(function () {

  const { tg } = window.AppCore;
  const usernameInput = document.getElementById("username");
  const appVersionEls = document.querySelectorAll(".app-version");

  // Version of the running build.
  appVersionEls.forEach((el) => {
    el.textContent = APP_VERSION ? "v" + APP_VERSION : "";
    el.hidden = !APP_VERSION;
  });

  // --- Telegram Web App integration (safe when running outside Telegram) ---
  if (tg) {
    tg.ready();
    tg.expand();

    // Match Telegram's native theme
    tg.setHeaderColor(tg.themeParams.bg_color || "#17212b");
    tg.setBackgroundColor(tg.themeParams.bg_color || "#0e1621");
  }

  // Prefill the username from Telegram (used only to give password managers a
  // stable identity; decryption relies solely on the password).
  if (!usernameInput.value) {
    usernameInput.value = tg && tg.initDataUnsafe && tg.initDataUnsafe.user
      ? (tg.initDataUnsafe.user.username || String(tg.initDataUnsafe.user.id))
      : "";
  }

  // --- Start ---------------------------------------------------------------
  window.AppCore.cleanupLegacyStorage();
  window.AppCore.wireSavePanel();
  window.Vault.initCache();
  window.AppCore.flushPending();
  window.EventsUI.init();
  window.AppShell.updateArrows();
})();
