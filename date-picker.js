"use strict";

/*
 * date-picker.js - the tap-only date picker (day grid, month grid, scrollable
 * year strip). It owns the overlay and the hidden "YYYY-MM-DD" value; the
 * events screen only asks it to open / close / relabel its button.
 *
 * Exposes: window.DatePicker
 */
(function () {

  const { pad2, pad4 } = window.AppCore;

  const eventDateBtn = document.getElementById("event-date-btn");
  const eventDateBtnText = document.getElementById("event-date-btn-text");
  const eventDateInput = document.getElementById("event-date-input");
  const datePicker = document.getElementById("date-picker");
  const dpMonths = document.getElementById("dp-months");
  const dpDays = document.getElementById("dp-days");
  const dpPreview = document.getElementById("dp-preview");
  const dpBack = document.getElementById("dp-back");
  const dpOk = document.getElementById("dp-ok");
  const dpTodayBtn = document.getElementById("dp-today");
  const dpYears = document.getElementById("dp-years");

  const DP_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DP_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const DP_LEAP_ANCHOR = 2000; // day count when the year is unknown
  const DP_YEAR_MIN = 1890;
  const dpState = { hasYear: false, y: DP_LEAP_ANCHOR, m: 1, d: 1 };
  let dpYearCells = null; // Map<year, button>, built once

  // Set by the screen that uses the picker: called once a date is committed.
  let onCommit = null;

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

  // --- Interactions --------------------------------------------------------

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
    if (onCommit) onCommit(); // the "pick a date" complaint is answered
    dpClose();
  });

  datePicker.addEventListener("click", (e) => {
    if (e.target === datePicker) dpClose(); // tap the backdrop to cancel
  });

  window.DatePicker = {
    open: dpOpen,
    close: dpClose,
    syncButton: syncDateButton,
    configure: (fn) => { onCommit = fn; },
  };
})();
