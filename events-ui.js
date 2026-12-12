"use strict";

/*
 * events-ui.js - the Events tracker UI (EVT1 / EVU1), a separate, unencrypted
 * database reachable from the lock screen as well as the unlocked vault: list,
 * event details, editor with repeat + advance reminders, its own cache bar.
 *
 * The data layer lives in events.js (window.EventsCore); the date overlay in
 * date-picker.js (window.DatePicker).
 * Exposes: window.EventsUI
 */
(function () {

  const {
    MAX_PAYLOAD, escapeHtml, highlight, fmtStamp,
    canSendData, sendToBot, confirmDialog, showSavePanel, pad2, pad4,
  } = window.AppCore;
  const { updateArrows, slideScreenIn, setTgBack } = window.AppShell;

  // --- DOM -----------------------------------------------------------------
  const lockScreen = document.getElementById("lock-screen");
  const mainScreen = document.getElementById("main-screen");
  const detailsScreen = document.getElementById("details-screen");
  const saveScreen = document.getElementById("save-screen");
  const eventsScreen = document.getElementById("events-screen");
  const eventScreen = document.getElementById("event-screen");

  const eventsMeta = document.getElementById("events-meta");
  const eventsList = document.getElementById("events-list");
  const eventsSearch = document.getElementById("events-search");
  const eventsClear = document.getElementById("events-clear");
  const eventsAdd = document.getElementById("events-add");
  const eventsLoadStage = document.getElementById("events-load-stage");
  const eventsListStage = document.getElementById("events-list-stage");
  const eventsCacheBar = document.getElementById("events-cache-bar");
  const eventsCacheText = document.getElementById("events-cache-text");
  const eventsCacheRefresh = document.getElementById("events-cache-refresh");
  const eventsPaste = document.getElementById("events-paste");
  const eventsPasteLoad = document.getElementById("events-paste-load");
  const eventsError = document.getElementById("events-error");

  const eventBack = document.getElementById("event-back");
  const eventTitle = document.getElementById("event-title");
  const eventBody = document.getElementById("event-body");
  const eventNameDisplay = document.getElementById("event-name-display");
  const eventCountdown = document.getElementById("event-countdown");
  const eventDateEl = document.getElementById("event-date");
  const eventRepeat = document.getElementById("event-repeat");
  const eventRemind = document.getElementById("event-remind");
  const eventNotes = document.getElementById("event-notes");
  const eventDelete = document.getElementById("event-delete");
  const eventEdit = document.getElementById("event-edit");
  const eventForm = document.getElementById("event-form");
  const eventName = document.getElementById("event-name");
  const eventDateInput = document.getElementById("event-date-input");
  const eventRepeatSelect = document.getElementById("event-repeat-select");
  const eventRepeatGroup = document.getElementById("event-repeat-group");
  const eventRemindGroup = document.getElementById("event-remind-group");
  const eventRemindHint = document.getElementById("event-remind-hint");
  const eventNotesInput = document.getElementById("event-notes-input");
  const eventError = document.getElementById("event-error");
  const eventCancel = document.getElementById("event-cancel");
  const eventSave = document.getElementById("event-save");

  // --- State ---------------------------------------------------------------
  const eventsState = {
    events: [],      // [{ i, t, d, r, n }]
    blob: "",        // the EVT1 file this screen is working with
    revision: "",    // its content revision
    cache: null,     // verified cached file { blob, revision, events } (not opened yet)
    query: "",
    selected: null,
    editing: false,
    editingId: null, // event id being edited (null = creating)
    origin: "lock",  // screen to return to when Events closes
    stage: "load",   // "load" (file card) | "list" (search + rows)
  };

  // --- Screen switching ----------------------------------------------------
  function handleEventsBack() {
    if (!eventScreen.hidden) {
      if (eventsState.editing) cancelEventEditor();
      else closeEventScreen();
      return;
    }
    if (!eventsScreen.hidden && eventsListStage.hidden) {
      // Load stage: return to the list when a file is already open, else leave.
      if (eventsState.blob) showEventsStage("list");
      else closeEvents();
      return;
    }
    closeEvents();
  }

  function showEventsStage(stage) {
    const list = stage === "list" && !!eventsState.blob;
    eventsState.stage = list ? "list" : "load";
    eventsListStage.hidden = !list;
    eventsLoadStage.hidden = list;
    // The loader is a card on the app backdrop (like the lock screen); the flat
    // panel fill would show up as a hard-edged rectangle around it.
    eventsScreen.classList.toggle("is-load", !list);

    if (list) {
      renderEvents();
    } else {
      eventsPaste.value = "";
      eventsPasteLoad.disabled = false;
      showEventsError("");
      renderEventsCacheBar();
    }
    updateArrows();
  }

  function openEvents() {
    if (!eventScreen.hidden || !detailsScreen.hidden || !saveScreen.hidden) return;
    eventsState.origin = lockScreen.hidden ? "main" : "lock";

    eventsScreen.hidden = false;
    lockScreen.hidden = true;
    mainScreen.hidden = true;
    saveScreen.hidden = true;

    showEventsStage(eventsState.blob ? "list" : "load");
    slideScreenIn(eventsScreen, 28);
    setTgBack(true, handleEventsBack);
  }

  function closeEvents() {
    if (!eventScreen.hidden) {
      closeEventScreen();
      return;
    }
    if (eventsScreen.hidden) return;

    // Same motion as the way in, just mirrored: Events is cut away and the
    // vault slides in from the left, fading in over the backdrop.
    eventsScreen.hidden = true;
    saveScreen.hidden = true;

    if (eventsState.origin === "main") {
      mainScreen.hidden = false;
      slideScreenIn(mainScreen, -28);
    } else {
      lockScreen.hidden = false;
      slideScreenIn(lockScreen, -28);
    }

    setTgBack(false);
    updateArrows();
  }

  // --- Errors / busy -------------------------------------------------------
  function showEventsError(message) {
    if (!message) {
      eventsError.hidden = true;
      eventsError.textContent = "";
      return;
    }
    eventsError.hidden = false;
    eventsError.textContent = message;
  }

  function showEventError(message) {
    if (!message) {
      eventError.hidden = true;
      eventError.textContent = "";
      return;
    }
    eventError.hidden = false;
    eventError.textContent = message;
  }

  function setEventBusy(busy) {
    eventSave.disabled = busy;
    eventCancel.disabled = busy;
  }

  // --- List ----------------------------------------------------------------
  function renderEventsMeta() {
    const n = eventsState.events.length;
    eventsMeta.textContent = n + " event" + (n === 1 ? "" : "s");
  }

  function renderEvents() {
    eventsList.innerHTML = "";
    renderEventsMeta();

    const q = eventsState.query.trim().toLowerCase();
    let items = window.EventsCore.sortEvents(eventsState.events, new Date());
    if (q) {
      items = items.filter((it) =>
        (it.ev.t + " " + it.ev.n).toLowerCase().indexOf(q) !== -1);
    }

    if (!items.length) {
      const li = document.createElement("li");
      li.className = "empty";
      li.textContent = eventsState.events.length
        ? "No matching events."
        : (eventsState.blob
          ? "No events yet \u2014 tap + to add one."
          : "No events loaded \u2014 paste the events file below.");
      eventsList.appendChild(li);
      eventsClear.hidden = !eventsState.query;
      return;
    }

    for (const it of items) eventsList.appendChild(eventItem(it, q));
    eventsClear.hidden = !eventsState.query;
  }

  function eventItem(it, q) {
    const evt = it.ev;
    const occ = it.occ;

    const li = document.createElement("li");
    li.className = "result-item event-item" + (occ.past ? " is-past" : "");
    li.tabIndex = 0;
    li.setAttribute("role", "button");
    li.setAttribute("aria-label", "Open event " + evt.t);

    const name = document.createElement("span");
    name.className = "result-name";
    name.innerHTML = highlight(evt.t, q);
    li.appendChild(name);

    const chip = document.createElement("span");
    chip.className = "event-chip" +
      (occ.past ? " past" : occ.days === 0 ? " today" : occ.days <= 7 ? " soon" : "");
    chip.textContent = window.EventsCore.countdownLabel(occ);
    li.appendChild(chip);

    const subParts = [window.EventsCore.dateLabel(occ.date, evt.r === "o")];
    if (evt.r !== "y") subParts.push(window.EventsCore.repeatLabel(evt.r));

    const sub = document.createElement("span");
    sub.className = "result-sub";
    sub.textContent = subParts.join(" \u00B7 ");
    li.appendChild(sub);

    const chevron = document.createElement("span");
    chevron.className = "result-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.textContent = "\u203A";
    li.appendChild(chevron);

    li.addEventListener("click", () => openEvent(evt));
    li.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        openEvent(evt);
      }
    });
    return li;
  }

  // --- Event details -------------------------------------------------------
  function openEvent(evt) {
    eventsState.selected = evt.i;
    eventsState.editing = false;
    eventsState.editingId = null;

    eventTitle.textContent = "Event";
    eventBody.hidden = false;
    eventForm.hidden = true;
    eventEdit.hidden = false;
    eventDelete.hidden = false;
    renderEventBody(evt);

    eventsScreen.hidden = true;
    eventScreen.hidden = false;
    updateArrows();
    setTgBack(true, handleEventsBack);
  }

  function renderEventBody(evt) {
    const occ = window.EventsCore.nextOccurrence(evt, new Date());

    eventNameDisplay.textContent = evt.t;
    eventCountdown.textContent = window.EventsCore.countdownLabel(occ);
    eventCountdown.className = "event-countdown" +
      (occ.past ? " past" : occ.days === 0 ? " today" : occ.days <= 7 ? " soon" : "");
    eventDateEl.textContent = window.EventsCore.dateLabel(occ.date, evt.r === "o");
    eventRepeat.textContent = window.EventsCore.repeatLabel(evt.r);
    eventRemind.textContent = window.EventsCore.leadLabel(evt);
    eventNotes.textContent = evt.n || "\u2014";
  }

  // --- Event editor --------------------------------------------------------
  function openEventEditor(evt) {
    eventsState.editing = true;
    eventsState.editingId = evt ? evt.i : null;
    eventsState.selected = evt ? evt.i : null;

    eventTitle.textContent = evt ? "Edit event" : "New event";
    eventBody.hidden = true;
    eventForm.hidden = false;
    eventEdit.hidden = true;
    eventDelete.hidden = true;
    showEventError("");

    eventName.value = evt ? evt.t : "";
    const today = new Date();
    // A legacy record (year 0) opens at the current year, except a one-time
    // event: it is tied to its year, so the GUI never invents one for it and
    // the date has to be picked again before it can be saved.
    const yearlessOneTime = !!evt && !evt.d[0] && evt.r === "o";
    const y = evt && evt.d[0] ? evt.d[0] : today.getFullYear();
    const m = evt ? evt.d[1] : today.getMonth() + 1;
    const d = evt ? evt.d[2] : today.getDate();
    eventDateInput.value = yearlessOneTime
      ? ""
      : pad4(y) + "-" + pad2(m) + "-" + pad2(d);
    eventRepeatSelect.value = evt ? evt.r : "y";
    updateEventRepeatUi();
    // A new event starts with no extra advance reminders; an existing one keeps
    // its own leads. The day itself is always reminded.
    setEventReminderUi(evt ? evt.a : []);
    window.DatePicker.syncButton();
    eventNotesInput.value = evt ? evt.n : "";

    eventsScreen.hidden = true;
    eventScreen.hidden = false;
    updateArrows();
    setTgBack(true, handleEventsBack);
    eventName.focus();
  }

  function updateEventRepeatUi() {
    const value = eventRepeatSelect.value || "y";
    eventRepeatGroup.querySelectorAll(".seg-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.repeat === value);
    });
  }

  // --- Extra advance reminders: one line, "On the day" is always on ---------
  function eventLeadButtons() {
    return eventRemindGroup.querySelectorAll(".seg-btn");
  }

  function readEventReminders() {
    const out = [];
    eventLeadButtons().forEach((btn) => {
      const days = Number(btn.dataset.days);
      if (days > 0 && btn.classList.contains("active")) out.push(days);
    });
    return out.sort((a, b) => a - b);
  }

  function updateEventReminderHint() {
    eventRemindHint.textContent = window.EventsCore.leadLabel({ a: readEventReminders() });
  }

  // The preset leads; anything else stored in "a" gets its own chip below.
  const EVENT_BASE_LEADS = [1, 3, 7];

  /**
   * Render the preset chips plus one removable chip per stored lead outside the
   * preset set, so a value like 5 (valid 1..60, e.g. written by an older client)
   * is shown instead of being silently dropped on the next save. The chips are
   * rebuilt per event, and "On the day" stays fixed.
   */
  function buildEventLeadChips(leads) {
    eventRemindGroup.querySelectorAll(".seg-btn.extra").forEach((btn) => btn.remove());
    const extras = (leads || []).map(Number)
      .filter((days) => days > 0 && EVENT_BASE_LEADS.indexOf(days) === -1)
      .sort((a, b) => a - b);
    extras.forEach((days) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn extra";
      btn.dataset.days = String(days);
      btn.textContent = days === 1 ? "1 day" : days + " days";
      btn.title = days + " days before";
      btn.setAttribute("aria-pressed", "false");
      eventRemindGroup.appendChild(btn);
    });
  }

  function setEventReminderUi(leads) {
    buildEventLeadChips(leads);
    const chosen = (leads || []).map(Number);
    eventLeadButtons().forEach((btn) => {
      const days = Number(btn.dataset.days);
      if (days === 0) {
        // The event's own day is always reminded; this chip only shows the fact.
        btn.classList.add("active");
        return;
      }
      btn.classList.toggle("active", chosen.indexOf(days) !== -1);
      btn.setAttribute("aria-pressed", btn.classList.contains("active") ? "true" : "false");
    });
    updateEventReminderHint();
  }

  function cancelEventEditor() {
    window.DatePicker.close();
    const wasNew = eventsState.editingId == null;
    eventsState.editing = false;
    eventsState.editingId = null;
    eventForm.hidden = true;

    if (wasNew) {
      closeEventScreen();
      return;
    }

    eventBody.hidden = false;
    eventEdit.hidden = false;
    eventDelete.hidden = false;
    eventTitle.textContent = "Event";
    const evt = eventsState.events.find((x) => x.i === eventsState.selected);
    if (evt) renderEventBody(evt);
    updateArrows();
  }

  function closeEventScreen() {
    window.DatePicker.close();
    eventScreen.hidden = true;
    eventForm.hidden = true;
    eventBody.hidden = false;
    eventEdit.hidden = false;
    eventDelete.hidden = false;
    eventsState.editing = false;
    eventsState.editingId = null;
    eventsState.selected = null;
    saveScreen.hidden = true;

    eventsScreen.hidden = false;
    lockScreen.hidden = true;
    mainScreen.hidden = true;

    showEventsStage("list");
    renderEventsCacheBar();
    setTgBack(true, handleEventsBack);
  }

  async function saveEventEditor(e) {
    e.preventDefault();
    if (eventSave.disabled) return;

    const t = eventName.value.trim();
    if (!t) {
      showEventError("Title is required.");
      return;
    }

    // Repeat mode and year are both required: the picker always yields a year,
    // and a one-time event is never saved without one.
    const r = eventRepeatSelect.value || "y";
    const parts = String(eventDateInput.value || "").split("-");
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!m || !d) {
      showEventError(r === "o"
        ? "Pick a date \u2014 a one-time event needs its year."
        : "Pick a date.");
      return;
    }
    if (!(y > 0)) {
      showEventError("Pick a year.");
      return;
    }
    const evt = {
      i: eventsState.editingId || window.EventsCore.newId(),
      t: t,
      d: [y, m, d],
      r: r,
      n: eventNotesInput.value.slice(0, window.EventsCore.MAX_NOTES),
      a: readEventReminders(),
    };

    const isEdit = eventsState.editingId != null;
    const baseRevision = eventsState.revision;
    const note = (isEdit ? "Updated event: " : "Added event: ") + t;
    const payload = window.EventsCore.buildUpdate(
      baseRevision, [{ id: evt.i, event: evt }], note);

    if (payload.length > MAX_PAYLOAD) {
      showEventError("This event is too large to send in one message \u2014 shorten the notes.");
      return;
    }

    setEventBusy(true);
    showEventError("");
    try {
      const idx = eventsState.events.findIndex((x) => x.i === evt.i);
      if (idx === -1) eventsState.events.push(evt);
      else eventsState.events[idx] = evt;

      await pushEventChange();

      eventsState.editing = false;
      eventsState.editingId = null;
      eventForm.hidden = true;
      eventBody.hidden = false;
      closeEventScreen();
      showSavePanel(payload, "events");
    } catch (err) {
      showEventError("Could not save: " + (err && err.message ? err.message : err));
    } finally {
      setEventBusy(false);
    }
  }

  function deleteEvent() {
    const evt = eventsState.events.find((x) => x.i === eventsState.selected);
    if (!evt) return;
    confirmDialog("Delete \u201C" + evt.t + "\u201D?").then(async (ok) => {
      if (!ok) return;
      const payload = window.EventsCore.buildUpdate(
        eventsState.revision,
        [{ del: true, id: evt.i }],
        "Deleted event: " + evt.t);
      eventsState.events = eventsState.events.filter((x) => x.i !== evt.i);
      await pushEventChange();
      closeEventScreen();
      showSavePanel(payload, "events");
    });
  }

  /** Rebuild + cache the events file after a local change, then repaint. */
  async function pushEventChange() {
    const blob = await window.EventsCore.buildContainer(eventsState.events);
    const rev = window.EventsCore.checksumOf(blob);
    eventsState.blob = blob;
    eventsState.revision = rev;
    eventsState.cache = { blob: blob, revision: rev, events: eventsState.events.slice() };
    window.EventsCore.markCurrent(rev);
    window.EventsCore.writeCache(blob, rev);
    renderEvents();
    renderEventsCacheBar();
    updateArrows();
  }

  // --- Loading the events file ---------------------------------------------
  /** One button, like the Vault lock screen: a pasted string wins, otherwise the
      cached file is opened. */
  function updateEventsLoadButton() {
    const pasted = !!eventsPaste.value.trim();
    eventsPasteLoad.textContent = !pasted && eventsState.cache ? "Open events" : "Load events";
  }

  function renderEventsCacheBar() {
    const cached = window.EventsCore.readCache();
    const status = window.EventsCore.cacheStatus(cached);

    eventsCacheRefresh.hidden = !canSendData();
    updateEventsLoadButton();

    if (status === "none") {
      eventsCacheBar.hidden = true;
      return;
    }

    eventsCacheBar.hidden = false;
    eventsCacheBar.classList.toggle("stale", status === "stale");

    const ts = fmtStamp(cached.savedAt);
    if (status === "current") {
      eventsCacheText.innerHTML = "Cached" + (ts ? " " + escapeHtml(ts) : "") +
        ', <span class="cache-verified">verified</span>';
    } else if (status === "stale") {
      eventsCacheText.innerHTML = "Cached " + escapeHtml(ts) +
        ', <span class="cache-unverified">outdated</span>';
    } else {
      eventsCacheText.innerHTML = 'Cached, <span class="cache-unverified">unverified</span>';
    }
  }

  async function loadEventsText(text) {
    const raw = window.EventsCore.extract(text);
    if (!raw) throw new Error('not an events file (expected "EVT1:\u2026")');

    // A pasted file is not necessarily the revision the launch URL advertised.
    window.EventsCore.readUrlStamp();

    const parsed = await window.EventsCore.parseContainer(raw);

    eventsState.events = parsed.events;
    eventsState.revision = parsed.revision;
    eventsState.blob = raw;
    eventsState.cache = { blob: raw, revision: parsed.revision, events: parsed.events };
    window.EventsCore.writeCache(raw, parsed.revision);

    eventsState.query = "";
    eventsSearch.value = "";
    eventsClear.hidden = true;
    showEventsError("");
    eventsPaste.value = "";

    showEventsStage("list");
    renderEventsCacheBar();
  }

  function initEvents() {
    if (!window.EventsCore) return;
    window.EventsCore.readUrlStamp();

    const cached = window.EventsCore.readCache();
    if (!cached) {
      renderEventsCacheBar();
      updateArrows();
      return;
    }

    // Verify the cached copy, but do NOT open it - the load card stays visible
    // (with the cache status and an Open button), exactly like the Vault lock
    // screen needs a password + tap before it shows records.
    window.EventsCore.parseContainer(cached.blob).then((parsed) => {
      if (!eventsState.blob) {
        eventsState.cache = {
          blob: cached.blob,
          revision: parsed.revision,
          events: parsed.events,
        };
      }
      renderEventsCacheBar();
      updateArrows();
    }).catch(() => {
      eventsState.cache = null;
      renderEventsCacheBar();
      updateArrows();
    });
  }

  /** Enter the verified cached events file (the single button with an empty
      Events string). */
  async function openCachedEvents() {
    const cached = eventsState.cache;
    if (!cached) {
      showEventsError("No cached events file \u2014 paste one below.");
      return;
    }
    eventsPasteLoad.disabled = true;
    try {
      const parsed = await window.EventsCore.parseContainer(cached.blob);
      eventsState.events = parsed.events;
      eventsState.revision = parsed.revision;
      eventsState.blob = cached.blob;
      eventsState.query = "";
      eventsSearch.value = "";
      eventsClear.hidden = true;
      showEventsError("");
      showEventsStage("list");
      renderEventsCacheBar();
    } catch (err) {
      eventsState.cache = null;
      showEventsError(err && err.message ? err.message : String(err));
      renderEventsCacheBar();
    } finally {
      eventsPasteLoad.disabled = false;
    }
  }

  // --- Events: interactions ------------------------------------------------
  eventBack.addEventListener("click", handleEventsBack);
  eventEdit.addEventListener("click", () => {
    const evt = eventsState.events.find((x) => x.i === eventsState.selected);
    if (evt) openEventEditor(evt);
  });
  eventDelete.addEventListener("click", deleteEvent);
  eventCancel.addEventListener("click", cancelEventEditor);
  eventForm.addEventListener("submit", saveEventEditor);
  eventRepeatGroup.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn) return;
    eventRepeatSelect.value = btn.dataset.repeat;
    updateEventRepeatUi();
  });
  eventRemindGroup.addEventListener("click", (e) => {
    const btn = e.target.closest(".seg-btn");
    if (!btn || btn.classList.contains("fixed")) return;
    btn.classList.toggle("active");
    btn.setAttribute("aria-pressed", btn.classList.contains("active") ? "true" : "false");
    updateEventReminderHint();
  });

  eventsAdd.addEventListener("click", () => openEventEditor(null));

  eventsSearch.addEventListener("input", () => {
    eventsState.query = eventsSearch.value;
    renderEvents();
  });
  eventsClear.addEventListener("click", () => {
    eventsSearch.value = "";
    eventsState.query = "";
    renderEvents();
    eventsSearch.focus();
  });

  eventsPaste.addEventListener("input", updateEventsLoadButton);

  eventsPasteLoad.addEventListener("click", async () => {
    const text = eventsPaste.value.trim();
    if (!text) {
      if (eventsState.cache) {
        await openCachedEvents();
        return;
      }
      showEventsError("Paste the events string first.");
      return;
    }
    eventsPasteLoad.disabled = true;
    try {
      await loadEventsText(text);
    } catch (err) {
      showEventsError(err && err.message ? err.message : String(err));
    } finally {
      eventsPasteLoad.disabled = false;
    }
  });

  eventsCacheRefresh.addEventListener("click", () => {
    if (!canSendData()) return;
    // Invalidate the stored events file before asking for a new one, so the
    // stale copy never wins on the next launch.
    window.EventsCore.clearCache();
    eventsState.cache = null;
    renderEventsCacheBar();
    if (!sendToBot("/refresh")) {
      showEventsError("This client refused the automatic send \u2014 send /refresh in the chat instead.");
      return;
    }
    setTimeout(() => {
      if (document.visibilityState === "visible") {
        showEventsError("The client didn\u2019t deliver the command \u2014 send /refresh in the chat instead.");
      }
    }, 1200);
  });

  // A committed date answers the editor's "pick a date" complaint.
  window.DatePicker.configure(() => showEventError(""));

  window.EventsUI = { init: initEvents, open: openEvents, back: handleEventsBack };
})();
