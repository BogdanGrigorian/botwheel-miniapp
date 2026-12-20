/*
 * events.js — SEPARATE EVENTS DATABASE (EVT1)
 * ===========================================
 * The events tracker keeps its own database, stored by the bot as a second
 * file next to the passwords vault. It is NOT part of the VLT3 container and it
 * is NOT encrypted.
 *
 * Formats:
 *   Event entry:   {"i":"<16hex>","t":…,"d":[y,m,d],"r":…,"n":…,"a":[3]}
 *   Events file:   "EVT1:<base64url(gzip({"v":1,"e":[<entry>,…]}))>.<8hex>"
 *   Update:        "EVU1:<baseRevision>" + "add:<id>:<base64url(entry)>" / "del:<id>" + "note: …"
 *
 *   i  event id (16 lowercase hex)
 *   t  title
 *   d  [year, month(1-12), day] — the year is always set (the current one by
 *      default); a legacy entry may carry 0, which the UI fills on edit
 *   r  repeat: y (yearly) | m (monthly) | w (weekly) | d (daily) | o (one-time)
 *   n  notes
 *   a  EXTRA advance reminder leads in days before the event (1-60, sorted,
 *      unique), for any repeat mode. The event's own day is always reminded, so
 *      0 is never stored; an absent or empty array means "no advance reminder".
 *
 *   Revision = sha256( sorted entry-JSON lines, each followed by \n )[:8],
 *   mirroring the VLT3 content revision so the bot can stamp "?e=".
 *   The bot stores each entry verbatim and rebuilds the file without parsing.
 *
 * Only web-platform APIs + CryptoCore helpers (base64url, SHA-256) are used.
 */

(function (global) {
  'use strict';

  var PREFIX = 'EVT1:';
  var UPDATE_PREFIX = 'EVU1:';
  var DB_VERSION = 1;
  var MAX_NOTES = 1500;
  var MAX_LEAD = 60; // the furthest a reminder may lead the event (days)
  var ID_RE = /^[0-9a-f]{16}$/;
  var REPEATS = ['y', 'm', 'w', 'd', 'o'];
  var REPEAT_LABELS = { y: 'Yearly', m: 'Monthly', w: 'Weekly', d: 'Daily', o: 'One-time' };

  var CACHE = {
    blob: 'events-blob',
    rev: 'events-revision',
    stamp: 'events-stamp',
    savedAt: 'events-saved-at',
  };
  var PENDING_KEY = 'events-pending';

  // localStorage keys are namespaced per Telegram user. AppCore (core.js) is
  // loaded after this file, so resolve the key at call time; the fallback
  // builds the same "botwheel-<uid>-<name>" key core.js uses.
  function storageKey(name) {
    if (global.AppCore && global.AppCore.storageKey) return global.AppCore.storageKey(name);
    var webApp = global.Telegram && global.Telegram.WebApp;
    var user = webApp && webApp.initDataUnsafe && webApp.initDataUnsafe.user;
    return 'botwheel-' + (user && user.id != null ? String(user.id) : 'anon') + '-' + name;
  }

  var encoder = new TextEncoder();
  var decoder = new TextDecoder();

  // The revision the app expects the bot to advertise ("?e=" in the launch URL).
  var urlStamp = { e: '', et: '' };

  function core() {
    return global.CryptoCore;
  }

  // -------------------------------------------------------------------------
  // Small helpers
  // -------------------------------------------------------------------------

  function jsonString(s) {
    return JSON.stringify(s == null ? '' : String(s));
  }

  function toInt(v) {
    var n = parseInt(v, 10);
    return isFinite(n) ? n : 0;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  async function gzip(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  async function gunzip(bytes) {
    var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /** 16 lowercase hex characters. */
  function newId() {
    var b = new Uint8Array(8);
    crypto.getRandomValues(b);
    var out = '';
    for (var i = 0; i < b.length; i++) {
      out += (b[i] + 0x100).toString(16).slice(1);
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Event model + canonical JSON
  // -------------------------------------------------------------------------

  /**
   * Extra advance reminder leads of an event: whole days before it (1-60),
   * sorted and deduped. The event's own day is always reminded and is not part
   * of this list, so absent/[] leaves the defaults untouched.
   */
  function leadsOf(ev) {
    var raw = ev && Array.isArray(ev.a) ? ev.a : [];
    var seen = [];
    var out = [];
    for (var k = 0; k < raw.length; k++) {
      var v = Number(raw[k]);
      if (!isFinite(v) || Math.floor(v) !== v || v < 1 || v > MAX_LEAD) continue;
      if (seen.indexOf(v) === -1) {
        seen.push(v);
        out.push(v);
      }
    }
    out.sort(function (x, y) { return x - y; });
    return out;
  }

  function eventFields(ev) {
    var leads = leadsOf(ev);
    // Omitted when there is no advance reminder, which keeps the entry (and the
    // revision) of events without one exactly as it always was.
    var leadsField = leads.length ? ',"a":[' + leads.join(',') + ']' : '';
    return '"t":' + jsonString(ev.t)
      + ',"d":[' + toInt(ev.d[0]) + ',' + toInt(ev.d[1]) + ',' + toInt(ev.d[2]) + ']'
      + ',"r":' + jsonString(ev.r)
      + ',"n":' + jsonString(ev.n)
      + leadsField;
  }

  function eventJson(ev) {
    return '{' + eventFields(ev) + '}';
  }

  /** Canonical entry — what the bot stores and the file carries. */
  function entryJson(ev) {
    return '{"i":' + jsonString(ev.i) + ',' + eventFields(ev) + '}';
  }

  function byId(a, b) {
    return a.i < b.i ? -1 : a.i > b.i ? 1 : 0;
  }

  /** Validate + normalize one event read from a file. Throws on malformed data. */
  function normalizeEvent(raw) {
    if (!raw || typeof raw !== 'object') throw new Error('invalid event');
    var i = String(raw.i || '').toLowerCase();
    if (!ID_RE.test(i)) throw new Error('invalid event id');
    var t = String(raw.t == null ? '' : raw.t).trim();
    if (!t) throw new Error('event without a title');
    var d = raw.d;
    if (!Array.isArray(d) || d.length !== 3) throw new Error('invalid event date');
    var y = toInt(d[0]);
    var m = toInt(d[1]);
    var day = toInt(d[2]);
    if (y < 0 || y > 9999 || m < 1 || m > 12 || day < 1 || day > 31) {
      throw new Error('invalid event date');
    }
    var r = String(raw.r || 'y');
    if (REPEATS.indexOf(r) === -1) throw new Error('invalid repeat');
    var n = String(raw.n == null ? '' : raw.n);
    return { i: i, t: t, d: [y, m, day], r: r, n: n, a: leadsOf(raw) };
  }

  async function revisionOf(events) {
    var sorted = events.slice().sort(byId);
    var text = '';
    for (var k = 0; k < sorted.length; k++) {
      text += entryJson(sorted[k]) + '\n';
    }
    return (await core().sha256Hex(text)).slice(0, 8);
  }

  function fileJson(events) {
    var sorted = events.slice().sort(byId);
    var out = '{"v":' + DB_VERSION + ',"e":[';
    for (var k = 0; k < sorted.length; k++) {
      if (k > 0) out += ',';
      out += entryJson(sorted[k]);
    }
    return out + ']}';
  }

  // -------------------------------------------------------------------------
  // Container (EVT1)
  // -------------------------------------------------------------------------

  async function buildContainer(events) {
    var gz = await gzip(encoder.encode(fileJson(events)));
    var rev = await revisionOf(events);
    return PREFIX + core().toBase64url(gz) + '.' + rev;
  }

  function checksumOf(str) {
    var s = String(str || '');
    var dot = s.lastIndexOf('.');
    return dot === -1 ? '' : s.slice(dot + 1);
  }

  /** Pull the "EVT1:…" token out of a possibly larger pasted text. */
  function extract(str) {
    var s = String(str == null ? '' : str).trim();
    var at = s.indexOf(PREFIX);
    if (at < 0) return '';
    s = s.slice(at);
    for (var i = 0; i < s.length; i++) {
      if (/\s/.test(s.charAt(i))) {
        s = s.slice(0, i);
        break;
      }
    }
    return s;
  }

  /** Parse + verify an EVT1 file -> { events, revision }. */
  async function parseContainer(str) {
    var value = extract(str);
    if (!value) throw new Error('not an events file (expected "EVT1:…")');

    var body = value.slice(PREFIX.length);
    var dot = body.lastIndexOf('.');
    if (dot < 0) throw new Error('events file: missing revision');
    var rev = body.slice(dot + 1);
    if (!/^[0-9a-f]{8}$/.test(rev)) throw new Error('events file: bad revision');

    var raw;
    try {
      raw = core().fromBase64url(body.slice(0, dot));
    } catch (e) {
      throw new Error('events file: invalid encoding');
    }

    var parsed;
    try {
      parsed = JSON.parse(decoder.decode(await gunzip(raw)));
    } catch (e) {
      throw new Error('events file: invalid content');
    }
    if (!parsed || parsed.v !== DB_VERSION || !Array.isArray(parsed.e)) {
      throw new Error('events file: unsupported version');
    }

    var events = parsed.e.map(normalizeEvent);
    var expected = await revisionOf(events);
    if (expected !== rev) throw new Error('events file: revision mismatch (damaged copy?)');
    return { events: events, revision: rev };
  }

  // -------------------------------------------------------------------------
  // Update payload (Mini App -> bot)
  // -------------------------------------------------------------------------

  /**
   * "EVU1:<baseRevision>", then one op per line, then an optional "note:".
   * ops: [{ id, event }] adds (also used for edits — same id overwrites),
   *      [{ id, del: true }] deletes.
   */
  function buildUpdate(baseRevision, ops, note) {
    var out = UPDATE_PREFIX + (baseRevision || '');
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      if (op.del) {
        out += '\ndel:' + op.id;
      } else {
        out += '\nadd:' + op.id + ':' + core().toBase64url(encoder.encode(entryJson(op.event)));
      }
    }
    if (note) {
      out += '\nnote: ' + String(note).replace(/\s+/g, ' ').trim();
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Recurrence
  // -------------------------------------------------------------------------

  function daysInMonth(year, month) {
    return new Date(year, month, 0).getDate();
  }

  function clampDay(year, month, day) {
    return Math.min(day, daysInMonth(year, month));
  }

  function dayNumber(year, month, day) {
    return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
  }

  function todayParts(now) {
    var d = now || new Date();
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
  }

  /**
   * Next occurrence of an event, in local calendar days.
   * -> { date: Date, days: number (0 = today), past: boolean }
   */
  function nextOccurrence(ev, now) {
    var t = todayParts(now);
    var todayNum = dayNumber(t.y, t.m, t.d);
    var y, m, day, num;

    if (ev.r === 'd') {
      return { date: new Date(t.y, t.m - 1, t.d), days: 0, past: false };
    }

    if (ev.r === 'o') {
      y = ev.d[0] || t.y;
      day = clampDay(y, ev.d[1], ev.d[2]);
      num = dayNumber(y, ev.d[1], day);
      return { date: new Date(y, ev.d[1] - 1, day), days: num - todayNum, past: num < todayNum };
    }

    if (ev.r === 'w') {
      var anchor = new Date(ev.d[0] || 2000, ev.d[1] - 1, ev.d[2]);
      var targetWd = anchor.getDay();
      var todayWd = new Date(t.y, t.m - 1, t.d).getDay();
      var delta = (targetWd - todayWd + 7) % 7;
      return { date: new Date(t.y, t.m - 1, t.d + delta), days: delta, past: false };
    }

    if (ev.r === 'm') {
      y = t.y;
      m = t.m;
      day = clampDay(y, m, ev.d[2]);
      num = dayNumber(y, m, day);
      if (num < todayNum) {
        m += 1;
        if (m > 12) { m = 1; y += 1; }
        day = clampDay(y, m, ev.d[2]);
        num = dayNumber(y, m, day);
      }
      return { date: new Date(y, m - 1, day), days: num - todayNum, past: false };
    }

    // yearly (default)
    y = t.y;
    day = clampDay(y, ev.d[1], ev.d[2]);
    num = dayNumber(y, ev.d[1], day);
    if (num < todayNum) {
      y += 1;
      day = clampDay(y, ev.d[1], ev.d[2]);
      num = dayNumber(y, ev.d[1], day);
    }
    return { date: new Date(y, ev.d[1] - 1, day), days: num - todayNum, past: false };
  }

  /** Age the person turns on `occ` — unused, kept for the bot's next version. */
  function ageAt(ev, occ) {
    if (ev.r !== 'y' || !ev.d[0]) return null;
    var age = occ.date.getFullYear() - ev.d[0];
    return age > 0 ? age : null;
  }

  function countdownLabel(occ) {
    if (occ.past) return 'Past';
    if (occ.days === 0) return 'Today';
    if (occ.days === 1) return 'Tomorrow';
    if (occ.days < 0) return 'Past';
    return 'in ' + occ.days + ' days';
  }

  function dateLabel(date, withYear) {
    var opts = { weekday: 'short', day: 'numeric', month: 'short' };
    if (withYear) opts.year = 'numeric';
    try {
      return date.toLocaleDateString(undefined, opts);
    } catch (e) {
      return withYear
        ? date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate())
        : pad2(date.getDate()) + '.' + pad2(date.getMonth() + 1);
    }
  }

  function repeatLabel(r) {
    return REPEAT_LABELS[r] || 'Yearly';
  }

  /** "On the day · 3 days before" — the reminder summary of an event. */
  function leadLabel(ev) {
    var leads = leadsOf(ev);
    var parts = ['On the day'];
    for (var k = 0; k < leads.length; k++) {
      parts.push(leads[k] + (leads[k] === 1 ? ' day before' : ' days before'));
    }
    return parts.join(' · ');
  }

  /** Upcoming first (soonest), finished one-time events last. */
  function sortEvents(events, now) {
    var items = events.map(function (ev) {
      return { ev: ev, occ: nextOccurrence(ev, now) };
    });
    items.sort(function (a, b) {
      if (a.occ.past !== b.occ.past) return a.occ.past ? 1 : -1;
      if (a.occ.past) return b.occ.days - a.occ.days;
      return a.occ.days - b.occ.days || a.ev.t.localeCompare(b.ev.t);
    });
    return items;
  }

  // -------------------------------------------------------------------------
  // Local cache (the bot's events file is the source of truth)
  // -------------------------------------------------------------------------

  function readCache() {
    try {
      var blob = localStorage.getItem(storageKey(CACHE.blob));
      if (!blob) return null;
      return {
        blob: blob,
        revision: localStorage.getItem(storageKey(CACHE.rev)) || checksumOf(blob),
        stamp: localStorage.getItem(storageKey(CACHE.stamp)) || '',
        savedAt: Number(localStorage.getItem(storageKey(CACHE.savedAt)) || 0),
      };
    } catch (e) {
      return null;
    }
  }

  function writeCache(blobText, revision) {
    try {
      var rev = revision || checksumOf(blobText);
      localStorage.setItem(storageKey(CACHE.blob), blobText);
      localStorage.setItem(storageKey(CACHE.rev), rev);
      localStorage.setItem(storageKey(CACHE.stamp), urlStamp.e && urlStamp.e === rev ? (urlStamp.et || '') : '');
      localStorage.setItem(storageKey(CACHE.savedAt), String(Date.now()));
    } catch (e) {
      // storage unavailable — caching is best-effort
    }
  }

  function clearCache() {
    try {
      Object.keys(CACHE).forEach(function (k) {
        localStorage.removeItem(storageKey(CACHE[k]));
      });
    } catch (e) {}
  }

  /** Read "?e=<revision>&et=<timestamp>" from the launch URL / start_param. */
  function readUrlStamp() {
    var rev = { e: '', et: '' };
    function absorb(params) {
      if (!params) return;
      rev.e = rev.e || params.get('e') || '';
      rev.et = rev.et || params.get('et') || '';
    }
    try { absorb(new URLSearchParams(location.search)); } catch (e) {}
    try {
      if (location.hash && location.hash.length > 1) {
        absorb(new URLSearchParams(location.hash.slice(1)));
      }
    } catch (e) {}
    var sp = global.Telegram && global.Telegram.WebApp
      && global.Telegram.WebApp.initDataUnsafe
      && global.Telegram.WebApp.initDataUnsafe.start_param;
    if (sp) {
      try { absorb(new URLSearchParams(sp)); } catch (e) {}
    }
    urlStamp = rev;
    return rev;
  }

  /** A locally applied change is assumed to become the bot's next revision. */
  function markCurrent(revision) {
    urlStamp.e = revision || '';
    urlStamp.et = String(Date.now());
  }

  // "none" | "current" | "stale" | "unknown"
  function cacheStatus(cached) {
    if (!cached) return 'none';
    if (urlStamp.e) return cached.revision === urlStamp.e ? 'current' : 'stale';
    return 'unknown';
  }

  function readPending() {
    try { return localStorage.getItem(storageKey(PENDING_KEY)) || ''; } catch (e) { return ''; }
  }

  function setPending(payload) {
    try { localStorage.setItem(storageKey(PENDING_KEY), payload); } catch (e) {}
  }

  function clearPending() {
    try { localStorage.removeItem(storageKey(PENDING_KEY)); } catch (e) {}
  }

  // -------------------------------------------------------------------------

  var api = {
    PREFIX: PREFIX,
    UPDATE_PREFIX: UPDATE_PREFIX,
    MAX_NOTES: MAX_NOTES,
    MAX_LEAD: MAX_LEAD,
    newId: newId,
    eventJson: eventJson,
    entryJson: entryJson,
    leadsOf: leadsOf,
    revisionOf: revisionOf,
    buildContainer: buildContainer,
    parseContainer: parseContainer,
    extract: extract,
    checksumOf: checksumOf,
    buildUpdate: buildUpdate,
    nextOccurrence: nextOccurrence,
    ageAt: ageAt,
    countdownLabel: countdownLabel,
    dateLabel: dateLabel,
    repeatLabel: repeatLabel,
    leadLabel: leadLabel,
    sortEvents: sortEvents,
    readUrlStamp: readUrlStamp,
    markCurrent: markCurrent,
    cacheStatus: cacheStatus,
    readCache: readCache,
    writeCache: writeCache,
    clearCache: clearCache,
    readPending: readPending,
    setPending: setPending,
    clearPending: clearPending,
  };

  global.EventsCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
