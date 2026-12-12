"use strict";

/*
 * shell.js - app chrome shared by the Vault and the Events screens:
 * which screen is visible, the horizontal navigation (edge arrows, swipe,
 * arrow keys), the Telegram BackButton and the theme.
 *
 * It knows nothing about records or events; it only moves between screens.
 * Exposes: window.AppShell
 */
(function () {

  const { tg } = window.AppCore;

  const lockScreen = document.getElementById("lock-screen");
  const mainScreen = document.getElementById("main-screen");
  const detailsScreen = document.getElementById("details-screen");
  const saveScreen = document.getElementById("save-screen");
  const eventsScreen = document.getElementById("events-screen");
  const eventScreen = document.getElementById("event-screen");
  const edgePrev = document.getElementById("edge-prev");
  const edgeNext = document.getElementById("edge-next");

  // --- Screens / BackButton ------------------------------------------------

  let tgBackHandler = null;

  function tgBackButtonOn(handler) {
    try {
      tg.BackButton.onClick(handler);
    } catch (e) {}
  }

  function setTgBack(show, handler) {
    if (!tg || !tg.BackButton) return;
    try {
      if (tgBackHandler) {
        tg.BackButton.offClick(tgBackHandler);
        tgBackHandler = null;
      }
      if (show && handler) {
        tgBackHandler = handler;
        tgBackButtonOn(handler);
        tg.BackButton.show();
      } else {
        tg.BackButton.hide();
      }
    } catch (e) {}
  }

  function updateArrows() {
    const blocked = !detailsScreen.hidden || !saveScreen.hidden;
    const vaultVisible = !lockScreen.hidden || !mainScreen.hidden;
    const eventsOpen = !eventsScreen.hidden;

    edgeNext.hidden = blocked || !vaultVisible || eventsOpen || !eventScreen.hidden;
    edgePrev.hidden = blocked || (!eventsOpen && eventScreen.hidden);
  }

  /** The one screen-switch motion, used in both directions: the leaving screen
      is cut away and the arriving one slides 28px in the swipe direction while
      fading in (0.22s ease-out). Identical curve going to Events and coming
      back. */
  function slideScreenIn(el, fromX) {
    if (!el || !el.animate) return;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    el.animate(
      [
        { transform: "translateX(" + fromX + "px)", opacity: 0 },
        { transform: "translateX(0)", opacity: 1 },
      ],
      { duration: 220, easing: "ease-out" }
    );
  }

  // --- Theme ---------------------------------------------------------------
  const THEME_KEY = "botwheel-theme";
  const themeButtons = document.querySelectorAll(".theme-btn");

  function applyTheme(name) {
    document.documentElement.setAttribute("data-theme", name);
    try {
      localStorage.setItem(THEME_KEY, name);
    } catch (e) {
      // storage unavailable - theme applies for this session only
    }
    themeButtons.forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.themeValue === name);
    });
  }

  (function initTheme() {
    // The switcher is hidden for now: always run the third (retro) theme.
    applyTheme("retro");
  })();

  themeButtons.forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeValue));
  });

  // --- Horizontal navigation ----------------------------------------------
  // The Events screens live in events-ui.js; these are only the entry points.
  const openEvents = () => (window.EventsUI ? window.EventsUI.open() : undefined);
  const eventsBack = () => (window.EventsUI ? window.EventsUI.back() : undefined);

  edgeNext.addEventListener("click", openEvents);
  edgePrev.addEventListener("click", eventsBack);

  // Swipe with a finger: left opens the events database, right returns to the
  // vault / lock screen. Touch events are used instead of pointer events because
  // WebView/Chrome cancels a pointer as soon as the page starts panning.
  (function initSwipe() {
    let sx = 0;
    let sy = 0;
    let lx = 0;
    let ly = 0;
    let tracking = false;

    // Controls and horizontal scrollers own their gestures.
    const blocked = (el) => !!(el && el.closest && el.closest(
      "input, textarea, select, button, a, [contenteditable='true'], .letter-strip"));

    const canSwipe = () =>
      detailsScreen.hidden && saveScreen.hidden && eventScreen.hidden;

    document.addEventListener("touchstart", (e) => {
      tracking = false;
      if (e.touches.length !== 1 || blocked(e.target) || !canSwipe()) return;
      const t = e.touches[0];
      sx = lx = t.clientX;
      sy = ly = t.clientY;
      tracking = true;
    }, { passive: true });

    document.addEventListener("touchmove", (e) => {
      if (!tracking || !e.touches.length) return;
      lx = e.touches[0].clientX;
      ly = e.touches[0].clientY;
    }, { passive: true });

    const finish = () => {
      if (!tracking) return;
      tracking = false;
      const dx = lx - sx;
      const dy = ly - sy;
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
      if (dx < 0 && (!lockScreen.hidden || !mainScreen.hidden)) openEvents();
      else if (dx > 0 && !eventsScreen.hidden) eventsBack();
    };

    document.addEventListener("touchend", (e) => {
      const t = e.changedTouches && e.changedTouches[0];
      if (tracking && t) {
        lx = t.clientX;
        ly = t.clientY;
      }
      finish();
    }, { passive: true });

    // The browser cancels the touch when it starts panning; judge the gesture
    // from the last known position so a horizontal flick still navigates.
    document.addEventListener("touchcancel", finish, { passive: true });
  })();

  document.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const el = document.activeElement;
    if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
    if (e.key === "ArrowRight" && !edgeNext.hidden) openEvents();
    if (e.key === "ArrowLeft" && !edgePrev.hidden) eventsBack();
  });

  window.AppShell = { updateArrows, slideScreenIn, setTgBack };
})();
