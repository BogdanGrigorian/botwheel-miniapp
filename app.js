"use strict";

// The cache-busting version of this very script (index.html loads
// "app.js?v=N"), shown on the lock screen so it is obvious which build runs.
const APP_VERSION = (function () {
  const src = (document.currentScript && document.currentScript.src) || "";
  const match = src.match(/[?&]v=([^&]+)/);
  return match ? match[1] : "";
})();

const passwordInput = document.getElementById("password");
const strengthEl = document.getElementById("strength");
const strengthFill = document.getElementById("strength-fill");
const strengthLabel = document.getElementById("strength-label");
const usernameInput = document.getElementById("username");
const loadBtn = document.getElementById("load-btn");
const lockForm = document.getElementById("lock-form");
const pasteField = document.getElementById("paste-field");
const pasteArea = document.getElementById("paste-area");
const result = document.getElementById("result");
const appVersionEls = document.querySelectorAll(".app-version");

const lockScreen = document.getElementById("lock-screen");
const mainScreen = document.getElementById("main-screen");
const searchInput = document.getElementById("search-input");
const clearBtn = document.getElementById("clear-btn");
const resultsEl = document.getElementById("results");
const letterStripWrap = document.getElementById("letter-strip-wrap");
const letterStripEl = document.getElementById("letter-strip");
const filterBar = document.getElementById("filter-bar");
const filterLabel = document.getElementById("filter-label");
const resetBtn = document.getElementById("reset-btn");
const vaultMetaEl = document.getElementById("vault-meta");
const cacheBar = document.getElementById("cache-bar");
const cacheText = document.getElementById("cache-text");
const cacheRefresh = document.getElementById("cache-refresh");

const detailsScreen = document.getElementById("details-screen");
const detailsBack = document.getElementById("details-back");
const detailsStatus = document.getElementById("details-status");
const detailsName = document.getElementById("details-name");
const detailsUrl = document.getElementById("details-url");
const detailsNotes = document.getElementById("details-notes");
const detailsLogin = document.getElementById("details-login");
const detailsEmail = document.getElementById("details-email");
const detailsPassword = document.getElementById("details-password");
const revealPasswordBtn = document.getElementById("reveal-password");

const detailsTitle = document.getElementById("details-title");
const detailsBody = document.getElementById("details-body");
const detailsEditBtn = document.getElementById("details-edit");
const editForm = document.getElementById("edit-form");
const editName = document.getElementById("edit-name");
const editLogin = document.getElementById("edit-login");
const editEmail = document.getElementById("edit-email");
const editPassword = document.getElementById("edit-password");
const editUrl = document.getElementById("edit-url");
const editNotes = document.getElementById("edit-notes");
const editError = document.getElementById("edit-error");
const editCancel = document.getElementById("edit-cancel");
const editSaveBtn = document.getElementById("edit-save");
const editRevealBtn = document.getElementById("edit-reveal");
const addBtn = document.getElementById("add-btn");

const saveScreen = document.getElementById("save-screen");
const saveBack = document.getElementById("save-back");
const saveCommand = document.getElementById("save-command");
const saveCopy = document.getElementById("save-copy");
const saveSend = document.getElementById("save-send");
const saveHint = document.getElementById("save-hint");
const detailsDeleteBtn = document.getElementById("details-delete");

// Version of the running build (the "?v=" from this script's own URL).
appVersionEls.forEach((el) => {
  el.textContent = APP_VERSION ? "v" + APP_VERSION : "";
  el.hidden = !APP_VERSION;
});

// --- Telegram Web App integration (safe when running outside Telegram) ---
const tg = window.Telegram?.WebApp;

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

// --- State ---
const state = {
  records: [],   // { id, cipher, n, u, o, l, e, p, lowerN, lowerU, lowerO, lowerL, lowerE, first }
  query: "",
  letter: null,  // active quick-search letter filter
  password: "",  // vault encryption key (kept in memory while unlocked)
  headerB64: "", // vault header (KDF params + salt), base64url
  salt: null,    // Uint8Array — per-vault salt for record keys
  kdf: null,     // vault KDF params, for record keys
  key: null,     // cached record CryptoKey (derived lazily)
  selected: null, // record id currently shown in the details view
  editing: false, // details screen is showing the edit form
  editingId: null, // id of the record being edited (null = creating a new one)
};

// One change (a record + its header + a note) must fit in a single Telegram
// message, so a record that would not is refused rather than silently lost.
const MAX_PAYLOAD = 4000;

// --- Local cache of the last inserted database ----------------------------
// The bot stamps every Mini App link it hands out with the vault's revision
// (?v=<version>&t=<updatedAtMillis>&c=<revision>). On open we compare that
// stamp with the container we cached in localStorage to decide whether the user
// still holds the latest database or must fetch it again.
//
// The comparison key is the container's 8-hex revision (it is content-based and
// survives bot restarts, unlike a wall-clock timestamp); the timestamp is still
// stored and shown to the user.
const CACHE_KEYS = {
  blob: "botwheel-vault-blob",
  c: "botwheel-vault-checksum",
  v: "botwheel-vault-version",
  t: "botwheel-vault-bot-timestamp",
  savedAt: "botwheel-vault-saved-at",
};

let serverRevision = { c: "", v: "", t: "" }; // from the URL the app was opened with
let preferredBlob = "";                        // verified cached copy, tried first

function checksumOf(blobText) {
  const s = String(blobText || "");
  const dot = s.lastIndexOf(".");
  return dot === -1 ? "" : s.slice(dot + 1);
}

function readUrlRevision() {
  const rev = { c: "", v: "", t: "" };
  const absorb = (params) => {
    if (!params) return;
    rev.c = rev.c || params.get("c") || "";
    rev.v = rev.v || params.get("v") || "";
    rev.t = rev.t || params.get("t") || "";
  };
  try { absorb(new URLSearchParams(location.search)); } catch (e) {}
  try {
    if (location.hash && location.hash.length > 1) {
      absorb(new URLSearchParams(location.hash.slice(1)));
    }
  } catch (e) {}
  const sp = tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param;
  if (sp) {
    try { absorb(new URLSearchParams(sp)); } catch (e) {}
  }
  return rev;
}

function readCache() {
  try {
    const blob = localStorage.getItem(CACHE_KEYS.blob);
    if (!blob) return null;
    return {
      blob,
      c: localStorage.getItem(CACHE_KEYS.c) || "",
      v: localStorage.getItem(CACHE_KEYS.v) || "",
      t: localStorage.getItem(CACHE_KEYS.t) || "",
      savedAt: Number(localStorage.getItem(CACHE_KEYS.savedAt) || 0),
    };
  } catch (e) {
    return null;
  }
}

function writeCache(blobText) {
  try {
    const c = checksumOf(blobText);
    // Only trust the link's version/timestamp when it describes this exact blob.
    const matches = serverRevision.c && c && serverRevision.c === c;
    localStorage.setItem(CACHE_KEYS.blob, blobText);
    localStorage.setItem(CACHE_KEYS.c, c);
    localStorage.setItem(CACHE_KEYS.v, matches ? serverRevision.v : "");
    localStorage.setItem(CACHE_KEYS.t, matches ? serverRevision.t : "");
    localStorage.setItem(CACHE_KEYS.savedAt, String(Date.now()));
  } catch (e) {
    // storage unavailable — caching is best-effort
  }
}

function clearCache() {
  try {
    Object.keys(CACHE_KEYS).forEach((k) => localStorage.removeItem(CACHE_KEYS[k]));
  } catch (e) {}
  preferredBlob = "";
}

// A saved vault that hasn't reached the bot yet (see flushPending()).
const PENDING_KEY = "botwheel-vault-pending";

function readPending() {
  try { return localStorage.getItem(PENDING_KEY) || ""; } catch (e) { return ""; }
}

function setPending(payload) {
  try { localStorage.setItem(PENDING_KEY, payload); } catch (e) {}
}

function clearPending() {
  try { localStorage.removeItem(PENDING_KEY); } catch (e) {}
}

// sendData() is only delivered when the Mini App was opened from the keyboard
// button. So a change saved from an inline/menu launch is queued here and
// pushed automatically the next time the app is opened that way. The vault
// queue goes first; the events queue (separate database) is tried next.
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

// Compact "YYYY-MM-DD HH:MM" stamp so the cache line stays on one row.
function fmtStamp(ms) {
  const n = Number(ms);
  if (!n) return "";
  const d = new Date(n);
  const p = (x) => String(x).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
    " " + p(d.getHours()) + ":" + p(d.getMinutes());
}

// "none"    — nothing cached yet (first run)
// "current" — cache matches the revision the bot advertised
// "stale"   — the bot has a different database; the user must re-insert it
// "unknown" — a cache exists but the link carried no revision to check against
function cacheStatus(cached) {
  if (!cached) return "none";
  if (serverRevision.c) return cached.c === serverRevision.c ? "current" : "stale";
  if (serverRevision.t && cached.t) return cached.t === serverRevision.t ? "current" : "stale";
  return "unknown";
}

function renderCacheBar() {
  const cached = readCache();
  const status = cacheStatus(cached);
  if (status === "none") {
    cacheBar.hidden = true;
    cacheRefresh.hidden = true;
    preferredBlob = "";
    return;
  }

  cacheBar.classList.toggle("stale", status === "stale");
  cacheBar.hidden = false;

  // "Refresh" asks the bot for the latest vault: sendData() closes the Mini App
  // and the bot replies in the chat with the current version (and a keyboard
  // URL carrying its revision). Only keyboard-button launches can send.
  cacheRefresh.hidden = !canSendData();

  if (status === "current") {
    preferredBlob = cached.blob;
    const ts = fmtStamp(serverRevision.t || cached.t || cached.savedAt);
    cacheText.innerHTML = "Cached" + (ts ? " " + escapeHtml(ts) : "") +
      ', <span class="cache-verified">verified</span>';
  } else if (status === "stale") {
    preferredBlob = "";
    cacheText.innerHTML = "Cached " + escapeHtml(fmtStamp(cached.t || cached.savedAt)) +
      ', <span class="cache-unverified">outdated</span>';
    pasteField.hidden = false;
    pasteArea.setAttribute("placeholder", "Paste the vault file content (VLT3:...)");
  } else {
    preferredBlob = cached.blob;
    cacheText.innerHTML = 'Cached, <span class="cache-unverified">unverified</span>';
  }
}

function initCache() {
  serverRevision = readUrlRevision();
  renderCacheBar();
}

// --- Helpers ---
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
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function firstLetter(name) {
  const ch = String(name || "").trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(ch) ? ch : "#";
}

// Lower score = better match; Infinity = no match.
function matchScore(rec, q) {
  const n = rec.lowerN;
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  const idx = n.indexOf(q);
  if (idx > 0 && !/[a-z0-9]/.test(n[idx - 1])) return 2; // word start in name
  if (idx !== -1) return 3;                               // substring in name
  const u = rec.lowerU;
  if (u.startsWith(q)) return 4;
  if (u.includes(q)) return 5;
  if (rec.lowerO.includes(q)) return 6;
  if (rec.lowerL.includes(q)) return 7;
  if (rec.lowerE.includes(q)) return 8;
  return Infinity;
}

// --- Unlock ---
// A record is { id, cipher, n, u, o, l, e, p }: `id` is the content hash the bot
// stores the row under, `cipher` is the encrypted r1. field and the rest is the
// decrypted plaintext (n is mandatory).
function buildIndex(records) {
  state.records = (records || []).map((r) => {
    const rec = {
      id: r.id,
      cipher: r.cipher,
      n: r.n || "",
      u: r.u || "",
      o: r.o || "",
      l: r.l || "",
      e: r.e || "",
      p: r.p || "",
    };
    recomputeRec(rec);
    return rec;
  });
  state.records.sort((a, b) => a.lowerN.localeCompare(b.lowerN));
}

// Keep the denormalised search fields in sync after an edit.
function recomputeRec(rec) {
  rec.lowerN = (rec.n || "").toLowerCase();
  rec.lowerU = (rec.u || "").toLowerCase();
  rec.lowerO = (rec.o || "").toLowerCase();
  rec.lowerL = (rec.l || "").toLowerCase();
  rec.lowerE = (rec.e || "").toLowerCase();
  rec.first = firstLetter(rec.n);
}

// Plain fields of a record - the canonical form that is hashed and encrypted.
function plainRecord(rec) {
  return { n: rec.n, u: rec.u, o: rec.o, l: rec.l, e: rec.e, p: rec.p };
}

function updateVaultMeta() {
  const count = state.records.length;
  vaultMetaEl.textContent = count + " record" + (count === 1 ? "" : "s");
}

function enterMainScreen(records) {
  buildIndex(records);
  state.query = "";
  state.letter = null;
  searchInput.value = "";
  updateVaultMeta();
  lockScreen.hidden = true;
  mainScreen.hidden = false;
  render();
  updateArrows();
  searchInput.focus();
}

// --- Rendering ---
function render() {
  renderResults();
  renderFilterBar();
  clearBtn.hidden = !state.query;
}

function renderFilterBar() {
  const active = state.query || state.letter;
  filterBar.hidden = !active;
  if (!active) return;
  filterLabel.textContent = state.letter
    ? `Filter: names starting with “${state.letter}”`
    : `Search: “${state.query}”`;
}

function resetFilter() {
  state.query = "";
  state.letter = null;
  searchInput.value = "";
  render();
  searchInput.focus();
}

function renderResults() {
  resultsEl.innerHTML = "";
  const q = state.query.trim().toLowerCase();

  let rows = [];
  if (state.letter) {
    rows = state.records
      .filter((rec) => rec.first === state.letter)
      .sort((a, b) => a.lowerN.localeCompare(b.lowerN));
    letterStripWrap.hidden = false;
    renderLetterStrip(state.letter);
    for (const rec of rows) resultsEl.appendChild(resultItem(rec, ""));
  } else if (q) {
    rows = state.records
      .map((rec) => ({ rec, score: matchScore(rec, q) }))
      .filter((m) => m.score !== Infinity)
      .sort((a, b) => a.score - b.score || a.rec.lowerN.localeCompare(b.rec.lowerN))
      .map((m) => m.rec);
    letterStripWrap.hidden = true;
    for (const rec of rows) resultsEl.appendChild(resultItem(rec, q));
  } else {
    rows = state.records.slice().sort((a, b) => a.lowerN.localeCompare(b.lowerN));
    letterStripWrap.hidden = false;
    renderLetterStrip(null);
    for (const rec of rows) resultsEl.appendChild(resultItem(rec, ""));
  }

  if (!rows.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = "No matches — try another query.";
    resultsEl.appendChild(empty);
    if (!state.letter) letterStripWrap.hidden = true;
  }
}

function resultItem(rec, q) {
  const li = document.createElement("li");
  li.className = "result-item";
  li.dataset.first = rec.first;
  li.tabIndex = 0;
  li.setAttribute("role", "button");
  li.setAttribute("aria-label", "Open record " + rec.n);

  const name = document.createElement("span");
  name.className = "result-name";
  name.innerHTML = highlight(rec.n, q);
  li.appendChild(name);

  const sub = [truncate(rec.u, 60), truncate(rec.o, 60)].filter(Boolean);
  if (sub.length) {
    const line = document.createElement("span");
    line.className = "result-sub";
    line.textContent = sub.join(" · ");
    li.appendChild(line);
  }

  const chevron = document.createElement("span");
  chevron.className = "result-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "›";
  li.appendChild(chevron);

  li.addEventListener("click", () => openRecord(rec));
  li.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openRecord(rec);
    }
  });

  return li;
}

function renderLetterStrip(activeLetter) {
  letterStripEl.innerHTML = "";
  const letters = [];
  for (const rec of state.records) {
    if (!letters.includes(rec.first)) letters.push(rec.first);
  }
  letters.sort((a, b) => {
    if (a === "#") return 1;
    if (b === "#") return -1;
    return a.localeCompare(b);
  });
  for (const letter of letters) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "strip-letter" + (letter === activeLetter ? " active" : "");
    btn.dataset.letter = letter;
    btn.textContent = letter;
    btn.addEventListener("click", () => {
      state.letter = state.letter === letter ? null : letter;
      state.query = "";
      searchInput.value = "";
      render();
    });
    letterStripEl.appendChild(btn);
  }
}

// --- Record details ---
let detailsData = { login: "", email: "", password: "" };
let passwordRevealed = false;

async function getCredentialKey() {
  if (!state.key) {
    state.key = await window.CryptoCore.deriveKey(state.password, state.salt, state.kdf);
  }
  return state.key;
}

function openRecord(rec) {
  state.selected = rec.id;
  state.editing = false;
  state.editingId = null;
  detailsTitle.textContent = "Record details";
  detailsEditBtn.hidden = false;
  detailsDeleteBtn.hidden = false;
  detailsBody.hidden = false;
  editForm.hidden = true;
  saveScreen.hidden = true;

  detailsName.textContent = rec.n || "—";

  if (rec.u) {
    detailsUrl.textContent = rec.u;
    detailsUrl.setAttribute("href", /^https?:\/\//i.test(rec.u) ? rec.u : "https://" + rec.u);
  } else {
    detailsUrl.textContent = "—";
    detailsUrl.removeAttribute("href");
  }

  detailsNotes.textContent = rec.o || "—";
  detailsLogin.textContent = rec.l || "—";
  detailsEmail.textContent = rec.e || "—";

  detailsData = { login: rec.l || "", email: rec.e || "", password: rec.p || "" };
  passwordRevealed = false;
  revealPasswordBtn.textContent = "Show";
  detailsPassword.textContent = maskPassword(detailsData.password);
  detailsStatus.hidden = true;

  mainScreen.hidden = true;
  detailsScreen.hidden = false;
  updateArrows();
}

function maskPassword(secret) {
  return secret ? "•".repeat(Math.max(8, secret.length)) : "—";
}

function closeDetails() {
  detailsScreen.hidden = true;
  mainScreen.hidden = false;
  state.selected = null;
  state.editing = false;
  state.editingId = null;
  editForm.hidden = true;
  detailsBody.hidden = false;
  detailsDeleteBtn.hidden = false;
  saveScreen.hidden = true;
  passwordRevealed = false;
  detailsData = { login: "", email: "", password: "" };
  detailsStatus.hidden = true;
  updateArrows();
}

// --- Create / update records ---
function setEditError(message) {
  if (!message) {
    editError.hidden = true;
    editError.textContent = "";
    return;
  }
  editError.hidden = false;
  editError.textContent = message;
}

function setEditBusy(busy) {
  editSaveBtn.disabled = busy;
  editCancel.disabled = busy;
}

async function openEditor(rec) {
  state.editing = true;
  state.editingId = rec ? rec.id : null;
  state.selected = rec ? rec.id : null;

  detailsTitle.textContent = rec ? "Edit record" : "New record";
  detailsEditBtn.hidden = true;
  detailsDeleteBtn.hidden = true;
  detailsBody.hidden = true;
  editForm.hidden = false;
  saveScreen.hidden = true;
  setEditError("");

  editName.value = rec ? rec.n : "";
  editLogin.value = rec ? rec.l : "";
  editEmail.value = rec ? rec.e : "";
  editUrl.value = rec ? rec.u : "";
  editNotes.value = rec ? rec.o : "";
  editPassword.value = rec ? rec.p : "";
  editPassword.type = "password";
  editRevealBtn.textContent = "Show";

  mainScreen.hidden = true;
  detailsScreen.hidden = false;
  updateArrows();
  editName.focus();
}

function cancelEditor() {
  const wasNew = state.editingId === null;
  state.editing = false;
  state.editingId = null;
  editForm.hidden = true;
  detailsBody.hidden = false;
  detailsEditBtn.hidden = false;
  detailsDeleteBtn.hidden = false;
  detailsTitle.textContent = "Record details";
  setEditError("");
  if (wasNew) closeDetails();
  updateArrows();
}

async function saveEditor(e) {
  e.preventDefault();
  if (editSaveBtn.disabled) return;

  const n = editName.value.trim();
  const password = editPassword.value;
  if (!n) { setEditError("Title is required."); return; }
  if (!password) { setEditError("Password is required."); return; }

  setEditBusy(true);
  setEditError("");
  try {
    const key = await getCredentialKey();
    const rec = plainRecord({
      n: n,
      u: editUrl.value.trim(),
      o: editNotes.value,
      l: editLogin.value.trim(),
      e: editEmail.value.trim(),
      p: password,
    });

    // The id is the hash of the canonical record: an edit is a delete of the old
    // id plus an add of the new one, both in this single message.
    const newId = await window.CryptoCore.recordId(rec);
    const cipher = await window.CryptoCore.encryptRecord(key, rec);

    // "Add" that matches an existing record's content is really an update: the
    // two collapse into the same id (and the bot stores one row per id).
    const existing = state.records.find((r) => r.id === newId);
    const previous = state.editingId != null
      ? state.records.find((r) => r.id === state.editingId)
      : (existing || null);
    const ops = [];
    if (previous && previous.id !== newId) ops.push({ del: true, id: previous.id });
    ops.push({ id: newId, cipher: cipher });

    const note = (previous ? "Updated record: " : "Added record: ") + n;
    const payload = window.CryptoCore.buildOpPayload(state.headerB64, ops, note);
    if (payload.length > MAX_PAYLOAD) {
      setEditError("This record is too large to send in one message — shorten the notes.");
      return;
    }

    if (previous) {
      previous.id = newId;
      previous.cipher = cipher;
      previous.n = rec.n;
      previous.u = rec.u;
      previous.o = rec.o;
      previous.l = rec.l;
      previous.e = rec.e;
      previous.p = rec.p;
      recomputeRec(previous);
    } else {
      const created = Object.assign({ id: newId, cipher: cipher }, rec);
      recomputeRec(created);
      state.records.push(created);
    }

    const target = previous || state.records[state.records.length - 1];
    endEditing();
    await pushChange(ops, payload, target);
  } catch (err) {
    setEditError("Could not save: " + (err && err.message ? err.message : err));
  } finally {
    setEditBusy(false);
  }
}

/** Leave the edit form and show the record's details again. */
function endEditing() {
  state.editing = false;
  state.editingId = null;
  editForm.hidden = true;
  detailsBody.hidden = false;
  detailsEditBtn.hidden = false;
  detailsDeleteBtn.hidden = false;
  detailsTitle.textContent = "Record details";
  updateArrows();
}

function deleteSelected() {
  const rec = state.records.find((r) => r.id === state.selected);
  if (!rec) return;
  confirmDialog("Delete \u201C" + rec.n + "\u201D?").then(async (ok) => {
    if (!ok) return;
    state.records = state.records.filter((r) => r.id !== rec.id);
    const note = "Deleted record: " + rec.n;
    const ops = [{ del: true, id: rec.id }];
    const payload = window.CryptoCore.buildOpPayload(state.headerB64, ops, note);
    closeDetails();
    await pushChange(ops, payload, null);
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

/**
 * Rebuild the container from the in-memory records, cache it as the local
 * revision, then hand the small update payload to the bot. `target` (optional)
 * is the record to re-open in the details view afterwards.
 */
async function pushChange(ops, payload, target) {
  const stored = state.records.map((r) => ({ i: r.id, d: r.cipher }));
  const container = await window.CryptoCore.buildVault(state.headerB64, stored);

  serverRevision = { c: window.CryptoCore.checksumOf(container), v: "", t: "" };
  writeCache(container);
  preferredBlob = container;

  state.records.sort((a, b) => a.lowerN.localeCompare(b.lowerN));
  updateVaultMeta();
  render();
  if (target) openRecord(target);
  showSavePanel(payload);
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

/** The SDK exposes sendData() at all (true even where it cannot be delivered). */
function hasSendData() {
  return !!(tg && typeof tg.sendData === "function");
}

function sendToBot(cmd) {
  try {
    tg.sendData(cmd); // service message the bot stores; closes the Mini App
    return true;
  } catch (e) {
    return false;
  }
}

// "vault" (VUP1, encrypted credentials) or "events" (EVU1, separate database).
let saveKind = "vault";

const saveTitleEl = document.getElementById("save-title");
const saveNoteEl = document.getElementById("save-note");

function clearPendingFor(kind) {
  if (kind === "events") window.EventsCore.clearPending();
  else clearPending();
}

function setPendingFor(kind, payload) {
  if (kind === "events") window.EventsCore.setPending(payload);
  else setPending(payload);
}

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
      ? "The events file is a separate, unencrypted database — only the bot stores it."
      : "The bot only stores the encrypted records — your password never leaves this device.";
  }
  saveHint.textContent = canAuto
    ? (isEvents
      ? "Tap \u201CSend to bot\u201D to store this event, or copy the update and paste it into the chat."
      : "Tap \u201CSend to bot\u201D to store this change, or copy it and paste it into the chat.")
    : (isEvents
      ? "Saved in this browser \u2014 not stored on the bot yet. Copy the update and paste it into the chat, or reopen the events file from the bot to send it automatically."
      : "Saved in this browser \u2014 not stored on the bot yet. Telegram only delivers the change when the Mini App is opened from the keyboard button in the chat, so tap \u201CCopy command\u201D and paste it there, or reopen the vault from that keyboard button to send it automatically.");
  saveScreen.hidden = false;
  updateArrows();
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

let flashStatusTimer = null;

function flashStatus() {
  detailsStatus.textContent = "Copied!";
  detailsStatus.hidden = false;
  clearTimeout(flashStatusTimer);
  flashStatusTimer = setTimeout(() => {
    detailsStatus.hidden = true;
  }, 1200);
}

// --- UI helpers ---
function showResult(message, isError) {
  result.hidden = false;
  result.textContent = message;
  result.classList.toggle("error", !!isError);
  result.classList.toggle("success", !isError);
}

function showPasteFallback() {
  pasteField.hidden = false;
  pasteArea.focus();
}

// --- Passphrase strength meter ---
// Heuristic only: a rough entropy estimate with penalties for obvious
// patterns, so the user gets feedback while typing. Never blocks unlocking.
function scorePassphrase(pw) {
  const p = String(pw || "");
  if (!p) return { score: 0, label: "" };

  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/[0-9]/.test(p)) pool += 10;
  if (/[^A-Za-z0-9]/.test(p)) pool += 33;

  let bits = pool > 0 ? Math.log2(pool) * p.length : 0;

  if (/^(.)\1*$/.test(p)) bits = Math.min(bits, 10);        // one repeated char
  if (/(.)\1{2,}/.test(p)) bits -= 10;                        // runs like "aaa"
  if (/^\d+$/.test(p)) bits -= 10;                           // digits only
  if (/(012|123|234|345|456|567|678|789|890)/.test(p)) bits -= 10;
  if (/(abc|bcd|cde|def|qwe|asd|zxc|pass|admin|letmein|welcome|qwerty|dragon)/i.test(p)) bits -= 15;
  if (bits < 0) bits = 0;

  let score;
  if (bits < 28) score = 0;
  else if (bits < 40) score = 1;
  else if (bits < 60) score = 2;
  else if (bits < 80) score = 3;
  else score = 4;

  const labels = ["Very weak", "Weak", "Fair", "Strong", "Excellent"];
  return { score, label: labels[score] };
}

function updateStrength() {
  const pw = passwordInput.value;
  if (!pw) {
    strengthEl.hidden = true;
    return;
  }
  const { score, label } = scorePassphrase(pw);
  strengthEl.hidden = false;
  strengthEl.dataset.score = String(score);
  strengthFill.style.width = ((score + 1) / 5 * 100) + "%";
  strengthLabel.textContent = "Strength: " + label;
}

function setBusy(busy) {
  loadBtn.disabled = busy;
}

// --- Load / decrypt ---
async function load() {
  if (loadBtn.disabled) return;
  setBusy(true);

  try {
    const password = passwordInput.value;
    if (!password) {
      showResult("Enter the password (encryption key).", true);
      return;
    }

    // Candidate sources. A non-empty database-string box is authoritative — if
    // it fails, we do NOT fall back. Otherwise try the cached copy, then the
    // clipboard buffer.
    const candidates = [];
    const pasted = pasteArea.value.trim();
    if (pasted) {
      candidates.push(pasted);
    } else {
      if (preferredBlob) candidates.push(preferredBlob);
      if (navigator.clipboard && navigator.clipboard.readText) {
        try {
          const clip = (await navigator.clipboard.readText()).trim();
          if (clip && !candidates.includes(clip)) candidates.push(clip);
        } catch (e) {
          // clipboard unavailable — nothing to add
        }
      }
    }

    if (!candidates.length) {
      showResult("No database string found — paste it below.", true);
      showPasteFallback();
      return;
    }

    showResult("Decrypting…");
    let lastError = null;
    for (const containerText of candidates) {
      try {
        const vault = await window.CryptoCore.openVault(containerText, password);
        result.hidden = true;
        writeCache(containerText);
        state.password = password;
        state.headerB64 = vault.headerB64;
        state.salt = vault.salt;
        state.kdf = vault.kdf;
        state.key = null;
        enterMainScreen(vault.records);
        return;
      } catch (err) {
        lastError = err;
      }
    }
    showResult("Failed to open vault: " + (lastError && lastError.message ? lastError.message : lastError), true);
  } catch (err) {
    showResult("Failed to open vault: " + (err && err.message ? err.message : err), true);
  } finally {
    setBusy(false);
  }
}

// --- Events ---
lockForm.addEventListener("submit", (e) => {
  e.preventDefault();
  load();
});
passwordInput.addEventListener("input", updateStrength);

searchInput.addEventListener("input", () => {
  state.letter = null; // typing overrides the quick-letter filter
  state.query = searchInput.value;
  render();
});

searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    searchInput.value = "";
    state.query = "";
    render();
  }
});

clearBtn.addEventListener("click", resetFilter);
resetBtn.addEventListener("click", resetFilter);

detailsBack.addEventListener("click", () => {
  if (state.editing) cancelEditor();
  else closeDetails();
});

detailsEditBtn.addEventListener("click", () => {
  const rec = state.records.find((r) => r.id === state.selected);
  if (rec) openEditor(rec);
});

detailsDeleteBtn.addEventListener("click", deleteSelected);

addBtn.addEventListener("click", () => openEditor(null));

editForm.addEventListener("submit", saveEditor);
editCancel.addEventListener("click", cancelEditor);

editRevealBtn.addEventListener("click", () => {
  const show = editPassword.type === "password";
  editPassword.type = show ? "text" : "password";
  editRevealBtn.textContent = show ? "Hide" : "Show";
});

saveBack.addEventListener("click", () => {
  saveScreen.hidden = true;
  updateArrows();
});

saveCopy.addEventListener("click", async () => {
  clearPendingFor(saveKind); // taking the manual route — don't auto-send later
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

revealPasswordBtn.addEventListener("click", () => {
  passwordRevealed = !passwordRevealed;
  revealPasswordBtn.textContent = passwordRevealed ? "Hide" : "Show";
  detailsPassword.textContent = passwordRevealed
    ? (detailsData.password || "—")
    : maskPassword(detailsData.password);
});

detailsLogin.addEventListener("click", async () => {
  await copyText(detailsData.login);
  flashStatus();
});

detailsEmail.addEventListener("click", async () => {
  await copyText(detailsData.email);
  flashStatus();
});

detailsPassword.addEventListener("click", async () => {
  await copyText(detailsData.password);
  flashStatus();
});

// --- Theme switcher ---
const THEME_KEY = "botwheel-theme";
const themeButtons = document.querySelectorAll(".theme-btn");

function applyTheme(name) {
  document.documentElement.setAttribute("data-theme", name);
  try {
    localStorage.setItem(THEME_KEY, name);
  } catch (e) {
    // storage unavailable — theme applies for this session only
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

// --- Cache controls ---
// "Refresh" hands the bot a /refresh over sendData(): the Mini App closes and
// the bot replies in the chat with the current vault (plus a keyboard whose URL
// carries its revision). Only keyboard-button launches can send; elsewhere it
// is hidden.
cacheRefresh.addEventListener("click", () => {
  if (!canSendData()) return;
  // Drop the cached container first: the bot is about to hand back a fresh
  // copy, so a stale one must not be preferred on the next launch.
  clearCache();
  renderCacheBar();
  try {
    tg.sendData("/refresh");
  } catch (e) {
    showResult("This client refused the automatic send — tap “Refresh database” in the chat instead.", true);
    return;
  }
  // If the app is still visible a moment later the client almost certainly
  // ignored the send (e.g. an inline/menu/direct-link launch).
  setTimeout(() => {
    if (document.visibilityState === "visible") {
      showResult("The client didn’t deliver the command — tap “Refresh database” in the chat instead.", true);
    }
  }, 1200);
});

// --- Events (a separate, unencrypted EVT1 database) ------------------------
// The events file is independent of the passwords vault: it has its own cache,
// its own revision stamp (?e=&et=) and its own EVU1 update payload. It is
// reachable from the lock screen as well, because no vault key is needed.
const eventsScreen = document.getElementById("events-screen");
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

const eventScreen = document.getElementById("event-screen");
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

const eventDateBtn = document.getElementById("event-date-btn");
const eventDateBtnText = document.getElementById("event-date-btn-text");
const datePicker = document.getElementById("date-picker");
const dpMonths = document.getElementById("dp-months");
const dpDays = document.getElementById("dp-days");
const dpPreview = document.getElementById("dp-preview");
const dpBack = document.getElementById("dp-back");
const dpOk = document.getElementById("dp-ok");
const dpTodayBtn = document.getElementById("dp-today");
const dpYears = document.getElementById("dp-years");

const edgePrev = document.getElementById("edge-prev");
const edgeNext = document.getElementById("edge-next");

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

let tgBackHandler = null;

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

function tgBackButtonOn(handler) {
  try {
    tg.BackButton.onClick(handler);
  } catch (e) {}
}

function updateArrows() {
  const blocked = !detailsScreen.hidden || !saveScreen.hidden;
  const vaultVisible = !lockScreen.hidden || !mainScreen.hidden;
  const eventsOpen = !eventsScreen.hidden;

  edgeNext.hidden = blocked || !vaultVisible || eventsOpen || !eventScreen.hidden;
  edgePrev.hidden = blocked || (!eventsOpen && eventScreen.hidden);
}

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

function pad2(n) {
  return n < 10 ? "0" + n : String(n);
}

function pad4(n) {
  return String(n).padStart(4, "0");
}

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
        ? "No events yet — tap + to add one."
        : "No events loaded — paste the events file below.");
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
  sub.textContent = subParts.join(" · ");
  li.appendChild(sub);

  const chevron = document.createElement("span");
  chevron.className = "result-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "›";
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
  eventNotes.textContent = evt.n || "—";
}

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
  syncDateButton();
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

// --- Extra advance reminders: one line, "On the day" is always on ---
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

// --- Tap-only date picker: day grid, month grid, scrollable year strip ---
const DP_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DP_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DP_LEAP_ANCHOR = 2000; // day count when the year is unknown
const DP_YEAR_MIN = 1890;
const dpState = { hasYear: false, y: DP_LEAP_ANCHOR, m: 1, d: 1 };
let dpYearCells = null; // Map<year, button>, built once

function dpDaysInMonth(y, m) {
  return new Date(y, m, 0).getDate();
}

/** Year used to count days in the month (a leap year when unknown). */
function dpDayAnchor() {
  return dpState.hasYear ? dpState.y : DP_LEAP_ANCHOR;
}

/** Hidden value is "YYYY-MM-DD"; a year of 0000 means "year unknown". */
function dpReadValue() {
  const parts = String(eventDateInput.value || "").split("-").map(Number);
  const now = new Date();
  const valid = parts.length === 3 && parts[1] > 0 && parts[2] > 0;
  return {
    hasYear: valid && parts[0] > 0,
    y: valid && parts[0] > 0 ? parts[0] : now.getFullYear(),
    m: valid ? parts[1] : now.getMonth() + 1,
    d: valid ? parts[2] : now.getDate(),
  };
}

function dpLabel(y, m, d, hasYear) {
  const dayMonth = d + " " + DP_MONTHS[m - 1];
  if (!hasYear) return dayMonth + " \u00B7 year unknown";
  const date = new Date(y, m - 1, d);
  if (isNaN(date.getTime())) return dayMonth;
  return DP_WEEKDAYS[date.getDay()] + " " + dayMonth + " " + y;
}

/** Label the date field from the hidden value. */
function syncDateButton() {
  if (!String(eventDateInput.value || "").trim()) {
    eventDateBtnText.textContent = "Pick a date";
    return;
  }
  const value = dpReadValue();
  eventDateBtnText.textContent = dpLabel(value.y, value.m, value.d, value.hasYear);
}

function dpOpen() {
  // There is no "unknown year" mode: the year is always set, defaulting to the
  // current one. Repeating events only use it as an anchor for the date.
  const value = dpReadValue();
  dpState.hasYear = value.hasYear;
  dpState.y = value.y;
  dpState.m = value.m;
  dpState.d = Math.min(value.d, dpDaysInMonth(value.hasYear ? value.y : DP_LEAP_ANCHOR, value.m));
  if (!dpState.hasYear) {
    dpState.hasYear = true;
    dpState.y = new Date().getFullYear();
  }
  datePicker.hidden = false;
  dpRender(true);
}

function dpClose() {
  datePicker.hidden = true;
}

function dpCell(label, value, active) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "dp-cell" + (active ? " active" : "");
  btn.dataset.v = String(value);
  btn.textContent = label;
  return btn;
}

/** Build the year strip once; only the active state changes afterwards. */
function dpBuildYears() {
  if (dpYearCells) return;
  dpYearCells = new Map();
  const max = new Date().getFullYear() + 10;
  dpYears.innerHTML = "";
  for (let year = DP_YEAR_MIN; year <= max; year += 1) {
    const btn = dpCell(String(year), year, false);
    btn.classList.add("dp-year");
    dpYears.appendChild(btn);
    dpYearCells.set(year, btn);
  }
}

/** Centre the strip on a year (unknown year parks it at today's year). */
function dpScrollYearTo(year, smooth) {
  const btn = dpYearCells && dpYearCells.get(year);
  if (!btn) return;
  const left = btn.getBoundingClientRect().left -
    dpYears.getBoundingClientRect().left +
    dpYears.scrollLeft -
    (dpYears.clientWidth - btn.offsetWidth) / 2;
  const target = Math.max(0, left);
  if (typeof dpYears.scrollTo === "function") {
    dpYears.scrollTo({ left: target, behavior: smooth ? "smooth" : "auto" });
  } else {
    dpYears.scrollLeft = target;
  }
}

function dpSyncYears(scrollToActive) {
  dpBuildYears();
  dpYearCells.forEach((btn, year) => {
    btn.classList.toggle("active", dpState.hasYear && year === dpState.y);
  });
  if (scrollToActive) {
    dpScrollYearTo(dpState.hasYear ? dpState.y : new Date().getFullYear());
  }
}

function dpRender(scrollYears) {
  dpPreview.textContent = dpLabel(dpState.y, dpState.m, dpState.d, dpState.hasYear);
  dpSyncYears(!!scrollYears);

  dpMonths.innerHTML = "";
  for (let mo = 1; mo <= 12; mo += 1) {
    dpMonths.appendChild(dpCell(DP_MONTHS[mo - 1], mo, mo === dpState.m));
  }

  const today = new Date();
  dpDays.innerHTML = "";
  const total = dpDaysInMonth(dpDayAnchor(), dpState.m);
  for (let day = 1; day <= total; day += 1) {
    const cell = dpCell(String(day), day, day === dpState.d);
    if (dpState.hasYear &&
        dpState.y === today.getFullYear() &&
        dpState.m === today.getMonth() + 1 &&
        day === today.getDate()) {
      cell.classList.add("today");
    }
    dpDays.appendChild(cell);
  }
}

/** Apply the tapped year and clamp the day to the month's length. */
function dpSetYear(year) {
  dpState.hasYear = true;
  dpState.y = year;
  dpState.d = Math.min(dpState.d, dpDaysInMonth(dpState.y, dpState.m));
  dpRender();
}

function cancelEventEditor() {
  dpClose();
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
  dpClose();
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
    showEventError("This event is too large to send in one message — shorten the notes.");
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
  if (!raw) throw new Error('not an events file (expected "EVT1:…")');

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

  // Verify the cached copy, but do NOT open it — the load card stays visible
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

// --- Events: interactions --------------------------------------------------
edgeNext.addEventListener("click", openEvents);
edgePrev.addEventListener("click", handleEventsBack);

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

eventDateBtn.addEventListener("click", dpOpen);

dpMonths.addEventListener("click", (e) => {
  const cell = e.target.closest(".dp-cell");
  if (!cell) return;
  dpState.m = Number(cell.dataset.v);
  dpState.d = Math.min(dpState.d, dpDaysInMonth(dpDayAnchor(), dpState.m));
  dpRender();
});

dpDays.addEventListener("click", (e) => {
  const cell = e.target.closest(".dp-cell");
  if (!cell) return;
  dpState.d = Number(cell.dataset.v);
  dpRender();
});

dpYears.addEventListener("click", (e) => {
  const cell = e.target.closest(".dp-cell");
  if (!cell) return;
  const year = Number(cell.dataset.v);
  dpSetYear(year);
  dpScrollYearTo(year, true); // bring the tapped year out of the faded edge
});

dpTodayBtn.addEventListener("click", () => {
  const now = new Date();
  dpState.y = now.getFullYear();
  dpState.hasYear = true;
  dpState.m = now.getMonth() + 1;
  dpState.d = now.getDate();
  dpRender(true);
});

dpBack.addEventListener("click", dpClose);

dpOk.addEventListener("click", () => {
  eventDateInput.value = pad4(dpState.hasYear ? dpState.y : 0) +
    "-" + pad2(dpState.m) + "-" + pad2(dpState.d);
  syncDateButton();
  showEventError(""); // the "pick a date" complaint is answered
  dpClose();
});

datePicker.addEventListener("click", (e) => {
  if (e.target === datePicker) dpClose(); // tap the backdrop to cancel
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
  try {
    tg.sendData("/refresh");
  } catch (e) {
    showEventsError("This client refused the automatic send — send /refresh in the chat instead.");
    return;
  }
  setTimeout(() => {
    if (document.visibilityState === "visible") {
      showEventsError("The client didn’t deliver the command — send /refresh in the chat instead.");
    }
  }, 1200);
});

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
    else if (dx > 0 && !eventsScreen.hidden) closeEvents();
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
  if (e.key === "ArrowLeft" && !edgePrev.hidden) handleEventsBack();
});

initCache();
flushPending();
initEvents();
updateArrows();
