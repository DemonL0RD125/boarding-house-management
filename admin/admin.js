import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, writeBatch, runTransaction, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { triageRepair, draftBillMessage, draftAnnouncement, summarizeBills, interpretNotice, explainAiError, CATEGORY_LABELS } from "./admin-ai.js";

const DP_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DP_DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DP_ISO = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^\d{2}:\d{2}$/;
const picIcon = (paths) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const DP_ICON = picIcon('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>');
const TP_ICON = picIcon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>');

const pad2 = (n) => String(n).padStart(2, "0");
const isoDate = (y, m, d) => `${y}-${pad2(m + 1)}-${pad2(d)}`;
const todayIso = () => {
  const d = new Date();
  return isoDate(d.getFullYear(), d.getMonth(), d.getDate());
};
const dateLabel = (v) => {
  if (!DP_ISO.test(v)) return "";
  const [y, m, d] = v.split("-").map(Number);
  return `${DP_MONTHS[m - 1]} ${d}, ${y}`;
};
const timeValue = (h, m) => `${pad2(h)}:${pad2(m)}`;
const hourLabel = (h) => `${h % 12 || 12} ${h >= 12 ? "PM" : "AM"}`;
const timeLabel = (v) => {
  if (!TIME_RE.test(v)) return "";
  const [h, m] = v.split(":").map(Number);
  return `${h % 12 || 12}:${pad2(m)} ${h >= 12 ? "PM" : "AM"}`;
};

const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
let activePicker = null;

function createPicker(input, { placeholder, icon, popClass, popLabel, popHeight, labelOf, prepare, draw, onClick, onChange }) {
  if (!input || input.dataset.picker) return;
  input.dataset.picker = "1";

  const read = () => nativeValue.get.call(input);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "date-btn";
  btn.id = `${input.id}Btn`;
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<span class="dp-text"></span>${icon}`;
  const text = btn.querySelector(".dp-text");

  const wrap = document.createElement("div");
  wrap.className = "dp";
  wrap.append(btn);

  const pop = document.createElement("div");
  pop.className = popClass;
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", popLabel);
  document.body.append(pop);

  const sync = () => {
    const label = labelOf(read());
    text.textContent = label || placeholder;
    btn.classList.toggle("filled", !!label);
  };

  Object.defineProperty(input, "value", {
    configurable: true,
    get() { return nativeValue.get.call(this); },
    set(v) { nativeValue.set.call(this, v); sync(); },
  });

  input.type = "hidden";
  input.after(wrap);
  document.querySelector(`label[for="${input.id}"]`)?.setAttribute("for", btn.id);
  input.form?.addEventListener("reset", () => {
    nativeValue.set.call(input, "");
    sync();
  });
  sync();

  const place = () => {
    const r = btn.getBoundingClientRect();
    const h = pop.offsetHeight || popHeight;
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= h + 12 || r.top < h + 12 ? r.bottom + 6 : r.top - h - 6;
    pop.style.top = `${Math.max(8, top)}px`;
    pop.style.left = `${Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - pop.offsetWidth - 8))}px`;
  };

  const api = {
    close() {
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (activePicker === api) activePicker = null;
    },
  };

  const redraw = () => {
    draw(pop, read());
    place();
  };

  const open = () => {
    if (activePicker && activePicker !== api) activePicker.close();
    prepare(read());
    draw(pop, read());
    pop.hidden = false;
    place();
    btn.setAttribute("aria-expanded", "true");
    activePicker = api;
  };

  const commit = (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    api.close();
    btn.focus();
  };

  const ctx = { pop, commit, redraw };
  btn.addEventListener("click", () => (pop.hidden ? open() : api.close()));
  pop.addEventListener("click", (e) => onClick(e, ctx));
  pop.addEventListener("change", (e) => onChange(e, ctx));

  document.addEventListener("click", (e) => {
    const path = e.composedPath();
    if (!pop.hidden && !path.includes(pop) && !path.includes(btn)) api.close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !pop.hidden) {
      api.close();
      btn.focus();
    }
  });
  window.addEventListener("resize", () => !pop.hidden && place());
  window.addEventListener("scroll", () => !pop.hidden && place(), true);
}

function createDatePicker(input, { placeholder = "Select a date" } = {}) {
  let view = { y: 0, m: 0 };

  createPicker(input, {
    placeholder,
    icon: DP_ICON,
    popClass: "calendar",
    popLabel: "Choose a date",
    popHeight: 340,
    labelOf: dateLabel,

    prepare(value) {
      const now = new Date();
      const [y, m] = DP_ISO.test(value) ? value.split("-").map(Number) : [now.getFullYear(), now.getMonth() + 1];
      view = { y, m: m - 1 };
    },

    draw(pop, value) {
      const now = new Date();
      const today = todayIso();
      const { y, m } = view;
      const first = new Date(y, m, 1).getDay();
      const days = new Date(y, m + 1, 0).getDate();
      const from = Math.min(now.getFullYear() - 1, y);
      const to = Math.max(now.getFullYear() + 5, y);
      const years = [];
      for (let i = from; i <= to; i++) years.push(i);

      let cells = DP_DOW.map((d) => `<span class="cal-dow">${d}</span>`).join("") + "<span></span>".repeat(first);
      for (let d = 1; d <= days; d++) {
        const v = isoDate(y, m, d);
        cells += `<button class="cal-day${v === value ? " sel" : ""}${v === today ? " today" : ""}" data-day="${d}" type="button">${d}</button>`;
      }

      pop.innerHTML = `<div class="cal-head">
        <button class="cal-nav" data-nav="-1" type="button" aria-label="Previous month">&lsaquo;</button>
        <select class="cal-month" aria-label="Month">${DP_MONTHS.map((n, i) => `<option value="${i}"${i === m ? " selected" : ""}>${n}</option>`).join("")}</select>
        <select class="cal-year" aria-label="Year">${years.map((n) => `<option${n === y ? " selected" : ""}>${n}</option>`).join("")}</select>
        <button class="cal-nav" data-nav="1" type="button" aria-label="Next month">&rsaquo;</button>
      </div>
      <div class="cal-grid">${cells}</div>
      <div class="cal-foot"><button class="cal-link" type="button" data-today>Today</button><button class="cal-link" type="button" data-clear>Clear</button></div>`;
    },

    onClick(e, { commit, redraw }) {
      const nav = e.target.closest("[data-nav]");
      const day = e.target.closest("[data-day]");
      if (nav) {
        view.m += Number(nav.dataset.nav);
        if (view.m < 0) { view.m = 11; view.y--; }
        if (view.m > 11) { view.m = 0; view.y++; }
        redraw();
      } else if (day) {
        commit(isoDate(view.y, view.m, Number(day.dataset.day)));
      } else if (e.target.closest("[data-today]")) {
        commit(todayIso());
      } else if (e.target.closest("[data-clear]")) {
        commit("");
      }
    },

    onChange(e, { redraw }) {
      if (e.target.classList.contains("cal-month")) view.m = Number(e.target.value);
      if (e.target.classList.contains("cal-year")) view.y = Number(e.target.value);
      redraw();
    },
  });
}

function createTimePicker(input, { placeholder = "Select a time" } = {}) {
  let time = { h: 12, m: 0 };

  createPicker(input, {
    placeholder,
    icon: TP_ICON,
    popClass: "time-picker",
    popLabel: "Choose a time",
    popHeight: 320,
    labelOf: timeLabel,

    prepare(value) {
      if (TIME_RE.test(value)) {
        const [h, m] = value.split(":").map(Number);
        time = { h, m };
      } else {
        const now = new Date();
        time = { h: now.getHours(), m: now.getMinutes() };
      }
    },

    draw(pop) {
      const hourOpts = Array.from({ length: 24 }, (_, h) =>
        `<option value="${h}"${h === time.h ? " selected" : ""}>${hourLabel(h)}</option>`
      ).join("");
      const minOpts = Array.from({ length: 60 }, (_, m) =>
        `<option value="${m}"${m === time.m ? " selected" : ""}>${pad2(m)}</option>`
      ).join("");

      pop.innerHTML = `<div class="tp-head"><h4>Select Time</h4></div>
        <div class="tp-body">
          <div class="tp-col">
            <label class="tp-label">Hour</label>
            <select class="tp-select tp-hour" aria-label="Hour">${hourOpts}</select>
          </div>
          <div class="tp-sep">:</div>
          <div class="tp-col">
            <label class="tp-label">Minute</label>
            <select class="tp-select tp-minute" aria-label="Minute">${minOpts}</select>
          </div>
        </div>
        <div class="tp-foot">
          <button class="cal-link" type="button" data-now>Now</button>
          <button class="cal-link" type="button" data-clear>Clear</button>
        </div>`;
    },

    onClick(e, { commit }) {
      if (e.target.closest("[data-now]")) {
        const now = new Date();
        commit(timeValue(now.getHours(), now.getMinutes()));
      } else if (e.target.closest("[data-clear]")) {
        commit("");
      }
    },

    onChange(e, { pop, commit }) {
      if (!e.target.matches(".tp-hour, .tp-minute")) return;
      commit(timeValue(Number(pop.querySelector(".tp-hour").value), Number(pop.querySelector(".tp-minute").value)));
    },
  });
}

const LOGIN_PAGE = "../index.html";
const MAX_FLOOR = 2;
const MAX_DECKS = 10;

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const peso = (n) =>
  "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const toMs = (ts) => {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds) return ts.seconds * 1000;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) ? 0 : t;
};
const fmtDate = (ts) =>
  ts ? new Date(toMs(ts)).toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "Just now";
const fmtDay = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString("en-PH", { dateStyle: "medium" });
};
const cap1 = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const initials = (name) => {
  const p = String(name || "").trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || "?") + (p[1]?.[0] || "")).toUpperCase();
};
const displayName = (u) => u.name || u.fullName || u.fullname || u.displayName || u.username || u.email || u.id;
const floorName = (n) => ({ 1: "1st Floor", 2: "2nd Floor" }[n] || `Floor ${n}`);
const isPending = (x) => !x.status || x.status === "pending";
const uidOf = (u) => u.uid || u.id;
const firstNameOf = (name) => {
  const raw = String(name || "");
  return raw.includes("@") ? "" : raw.trim().split(/\s+/)[0];
};

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const ICON = {
  floor: svg('<path d="M3 21V9l9-6 9 6v12"/><path d="M3 15h18"/>'),
  bed: svg('<path d="M3 18v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7"/><path d="M3 15h18"/><path d="M3 18v2M21 18v2"/>'),
  deck: svg('<path d="M4 3v18M20 3v18"/><path d="M4 8h16M4 12h16M4 17h16"/>'),
  people: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6M18 14.3c1.8.8 3 2.6 3 4.7"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>'),
  inbox: svg('<path d="M3 13h5l1 3h6l1-3h5"/><path d="M5 5h14l2 8v6H3v-6z"/>'),
  room: svg('<path d="M3 21V7a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14"/><path d="M15 11h4a2 2 0 0 1 2 2v8"/><path d="M2 21h20"/>'),
  card: svg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>'),
};

const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#e6f0ff"/><circle cx="32" cy="25" r="11" fill="#2dd4bf"/><path d="M10 60c2-13 12-20 22-20s20 7 22 20z" fill="#2dd4bf"/></svg>`
  );

function toast(message, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = message;
  $("#toasts").append(el);
  requestAnimationFrame(() => el.classList.add("show"));
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, 3800);
}

function fail(err) {
  console.error(err);
  toast(
    err?.code === "permission-denied"
      ? "Permission denied. Check your Firestore rules and that this account has role: admin."
      : err?.message || "Something went wrong. Try again.",
    "error"
  );
}

async function run(btn, fn) {
  if (btn) btn.disabled = true;
  try {
    await fn();
  } catch (err) {
    fail(err);
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

async function withDrafting(btn, task) {
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Drafting…";
  try {
    await task();
  } catch (err) {
    console.error(err);
    toast(explainAiError(err), "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
}

let confirmResolve = null;
function settleConfirm(value) {
  if (!confirmResolve) return;
  const resolve = confirmResolve;
  confirmResolve = null;
  resolve(value);
}
function openModal(modal) {
  modal.hidden = false;
  document.body.classList.add("modal-open");
}
function closeModal(modal) {
  modal.hidden = true;
  if (modal.id === "confirmModal") settleConfirm(false);
  if (!$$(".modal:not([hidden])").length) document.body.classList.remove("modal-open");
}
function confirmDialog({ title, text, okLabel = "Confirm", danger = false }) {
  $("#confirmTitle").textContent = title;
  $("#confirmText").textContent = text;
  const ok = $("#confirmOk");
  ok.textContent = okLabel;
  ok.className = `btn ${danger ? "btn-danger" : "btn-primary"}`;
  openModal($("#confirmModal"));
  return new Promise((resolve) => (confirmResolve = resolve));
}
$("#confirmOk").addEventListener("click", () => {
  settleConfirm(true);
  closeModal($("#confirmModal"));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-close]")) return;
  const modal = e.target.closest(".modal");
  if (modal) closeModal(modal);
});

const sidebar = $("#sidebar");
const overlay = $("#overlay");
const openSidebar = () => { sidebar.classList.add("open"); overlay.classList.add("show"); };
function closeSidebar() { sidebar.classList.remove("open"); overlay.classList.remove("show"); }
$("#menuToggle").addEventListener("click", openSidebar);
overlay.addEventListener("click", closeSidebar);

const gl = { filter: "all", q: "", uid: "" };

function resetGatePane() {
  gl.uid = "";
  $("#glDetail").hidden = true;
  $("#glMain").hidden = false;
}

const PAGE_DESC = {
  "manage-rooms": "Add or remove rooms, set their status and handle reservations.",
  "repair-request": "Confirm or reject repair requests sent by tenants. Handled requests move to Request History.",
  "user-bills": "Pick a tenant and the bill fills in from Meter Bill Setup. Review it and send.",
  "announcements": "Send private notices to individual tenants or post public announcements.",
  "gate-log": "Who timed in and out of the boarding house, and when. Click a tenant to see their time monitoring."
};

function showSection(id) {
  const btn = $(`.nav-btn[data-target="${id}"]`);
  const view = document.getElementById(id);
  if (!btn || !view) return;
  $$(".nav-btn").forEach((b) => b.classList.remove("active"));
  $$(".view").forEach((v) => v.classList.remove("active"));
  btn.classList.add("active");
  view.classList.add("active");
  const title = $(".nav-text", btn).textContent;
  $("#pageTitle").textContent = title;
  document.title = title;
  $("#pageDesc").textContent = PAGE_DESC[id] || "";

  resetGatePane();
}
$$(".nav-btn[data-target]").forEach((btn) =>
  btn.addEventListener("click", () => {
    showSection(btn.dataset.target);
    history.replaceState(null, "", `#${btn.dataset.target}`);
    closeSidebar();
  })
);
if (location.hash) showSection(location.hash.slice(1));

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  $$(".modal:not([hidden])").forEach(closeModal);
  closeSidebar();
});

const profileImg = $("#profileImg");
profileImg.src = DEFAULT_AVATAR;
profileImg.addEventListener("error", () => { profileImg.src = DEFAULT_AVATAR; });

async function doSignOut() {
  try { await signOut(auth); } catch (err) { console.error(err); }
  location.href = LOGIN_PAGE;
}
$("#signOutBtn").addEventListener("click", doSignOut);
$("#gateSignOut").addEventListener("click", doSignOut);

$("#gateLogin").href = LOGIN_PAGE;
function showGate({ title, text, login = true, signOutBtn = false }) {
  $("#gateTitle").textContent = title;
  $("#gateText").textContent = text;
  $("#gateLogin").hidden = !login;
  $("#gateSignOut").hidden = !signOutBtn;
  $("#gateActions").hidden = !(login || signOutBtn);
  $("#gate").hidden = false;
}
const hideGate = () => { $("#gate").hidden = true; };

const state = { rooms: [], reservations: [], repairs: [], users: [], bills: [], logs: [], proofs: [], announcements: [], templates: [], noticeLogs: [] };
let floorFilter = "all";
let adminEmail = "";
let adminUid = "";
let started = false;
const failedListeners = new Set();

function listen(name, key, onChange) {
  onSnapshot(
    collection(db, name),
    (snap) => {
      state[key] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      onChange();
    },
    (err) => {
      console.error(`[${name}]`, err);
      if (failedListeners.has(name)) return;
      failedListeners.add(name);
      toast(
        err.code === "permission-denied"
          ? `Can't read "${name}": permission denied. Check your Firestore rules.`
          : `Could not load ${name}: ${err.message}`,
        "error"
      );
    }
  );
}

function queueNotification(batch, userId, title, message, type, extra = {}) {
  if (!userId) return;
  batch.set(doc(collection(db, "notifications")), {
    userId, title, message, type, read: false, createdAt: serverTimestamp(), ...extra,
  });
}

const STATUS = {
  available: { badge: "Available", btn: "Available" },
  occupied: { badge: "Occupied", btn: "Occupied" },
  reserved: { badge: "Reserved", btn: "Reserved" },
  maintenance: { badge: "Under Maintenance", btn: "Maintenance" },
};
const capacityOf = (r) => Number(r.capacity) || (r.bedType === "double" ? (Number(r.deckCount) || 1) * 2 : 1);
const occupantsOf = (r) => Math.min(capacityOf(r), Math.max(Number(r.occupants) || 0, tenantsOf(r).length));
const fillStatus = (occupants, capacity) => (occupants >= capacity ? "occupied" : "available");
const decksOf = (r) => Number(r.deckCount) || Math.ceil(capacityOf(r) / 2);
function statusOf(r) {
  if (r.status === "maintenance") return "maintenance";
  if (tenantsOf(r).some((t) => t.reserved)) return "reserved";
  if (r.status === "reserved" && !r.reservedFor && !r.reservedUserId) return "reserved";
  return fillStatus(occupantsOf(r), capacityOf(r));
}
function makeLabel(status, occupants, capacity) {
  const counted = status === "occupied" || (status === "available" && occupants > 0);
  return counted && capacity > 1 ? `${STATUS[status].badge} ${occupants}/${capacity}` : STATUS[status].badge;
}

const emptyRow = (title, text, icon = ICON.inbox) =>
  `<div class="empty-row"><div class="empty-icon">${icon}</div><h4>${esc(title)}</h4><p>${esc(text)}</p></div>`;
const statCard = (label, value, dot = "") =>
  `<div class="stat-card"><div class="stat-label">${dot ? `<span class="dot ${dot}"></span>` : ""}${esc(label)}</div><div class="stat-value">${esc(value)}</div></div>`;

const PHOTO_MAX = 4;
const PHOTO_WIDTH = 800;
const PHOTO_CHARS = 180000;
const photosOf = (r) => (Array.isArray(r.photos) ? r.photos.filter((p) => typeof p === "string" && p.startsWith("data:image/")) : []);
const clamp = (n) => Math.min(1, Math.max(0, n));

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't open that picture. Use a JPG or PNG file."));
    img.src = src;
  });

function createPhotoField(root, onChange = () => {}) {
  root.innerHTML = `<input type="file" accept="image/*" multiple hidden />
    <div class="photo-grid"></div>
    <button type="button" class="btn btn-ghost btn-sm" data-photo="add">Add pictures</button>
    <div class="photo-crop" hidden>
      <p class="crop-hint">Drag the picture to position it.</p>
      <div class="crop-frame" tabindex="0" aria-label="Picture position. Use the arrow keys to move it."><img alt="" draggable="false" /></div>
      <label class="crop-zoom">Zoom <input type="range" min="1" max="3" step="0.01" /></label>
      <div class="crop-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-photo="cancel">Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" data-photo="use">Use photo</button>
      </div>
    </div>`;
  const input = $("input[type=file]", root);
  const grid = $(".photo-grid", root);
  const addBtn = $('[data-photo="add"]', root);
  const crop = $(".photo-crop", root);
  const frame = $(".crop-frame", root);
  const view = $("img", frame);
  const zoom = $("input[type=range]", root);
  let items = [];
  let queue = [];
  let draft = null;
  let drag = null;
  let session = 0;

  const size = () => {
    const ratio = draft.img.naturalWidth / draft.img.naturalHeight / (4 / 3);
    return { w: Math.max(1, ratio) * draft.zoom, h: Math.max(1, 1 / ratio) * draft.zoom };
  };
  const paint = () => {
    const { w, h } = size();
    Object.assign(view.style, { width: `${w * 100}%`, height: `${h * 100}%`, left: `${(1 - w) * draft.px * 100}%`, top: `${(1 - h) * draft.py * 100}%` });
  };
  const move = (dx, dy) => {
    const { w, h } = size();
    if (w > 1) draft.px = clamp(draft.px - dx / (frame.clientWidth * (w - 1)));
    if (h > 1) draft.py = clamp(draft.py - dy / (frame.clientHeight * (h - 1)));
    paint();
  };
  const render = () => {
    grid.innerHTML = items
      .map(
        (p, i) => `<figure class="photo-item">
          <img src="${esc(p.data)}" alt="Room picture ${i + 1}" />
          ${i === 0 ? '<span class="photo-cover">Cover</span>' : ""}
          <figcaption>
            <button type="button" data-photo="adjust" data-index="${i}">Adjust</button>
            <button type="button" data-photo="remove" data-index="${i}">Remove</button>
          </figcaption>
        </figure>`
      )
      .join("");
    addBtn.hidden = !!draft || items.length >= PHOTO_MAX;
    crop.hidden = !draft;
  };
  const edit = async (next) => {
    const mine = session;
    const img = await loadImage(next.src);
    if (mine !== session) return;
    draft = { ...next, img };
    view.src = next.src;
    zoom.value = draft.zoom;
    render();
    paint();
    frame.focus();
  };
  const nextInQueue = async () => {
    const file = queue.shift();
    if (!file) return;
    try {
      await edit({ src: URL.createObjectURL(file), zoom: 1, px: 0.5, py: 0.5, index: -1 });
    } catch (err) {
      fail(err);
      await nextInQueue();
    }
  };
  const exportDraft = () => {
    const { img, px, py } = draft;
    const { w, h } = size();
    const sw = img.naturalWidth / w;
    const sh = img.naturalHeight / h;
    const canvas = document.createElement("canvas");
    let width = PHOTO_WIDTH;
    let quality = 0.82;
    let data = "";
    do {
      canvas.width = width;
      canvas.height = width * 0.75;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, (img.naturalWidth - sw) * px, (img.naturalHeight - sh) * py, sw, sh, 0, 0, canvas.width, canvas.height);
      data = canvas.toDataURL("image/jpeg", quality);
      if (quality > 0.5) quality -= 0.1;
      else width -= 100;
    } while (data.length > PHOTO_CHARS && width >= 300);
    return data;
  };
  const changed = () => onChange(items.map((p) => p.data));

  input.addEventListener("change", () => {
    const files = [...input.files].filter((f) => f.type.startsWith("image/"));
    const room = PHOTO_MAX - items.length;
    if (files.length > room) toast(`A room can have up to ${PHOTO_MAX} pictures.`, "error");
    queue = files.slice(0, room);
    input.value = "";
    if (queue.length) root.hidden = false;
    nextInQueue();
  });
  zoom.addEventListener("input", () => {
    if (!draft) return;
    draft.zoom = Number(zoom.value);
    paint();
  });
  frame.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    frame.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY };
  });
  frame.addEventListener("pointermove", (e) => {
    if (!drag || !draft) return;
    move(e.clientX - drag.x, e.clientY - drag.y);
    drag = { x: e.clientX, y: e.clientY };
  });
  ["pointerup", "pointercancel"].forEach((type) => frame.addEventListener(type, () => (drag = null)));
  frame.addEventListener("keydown", (e) => {
    const step = { ArrowLeft: [-12, 0], ArrowRight: [12, 0], ArrowUp: [0, -12], ArrowDown: [0, 12] }[e.key];
    if (!step || !draft) return;
    e.preventDefault();
    move(...step);
  });
  root.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-photo]");
    if (!btn) return;
    const act = btn.dataset.photo;
    const i = Number(btn.dataset.index);
    if (act === "add") input.click();
    else if (act === "adjust") edit({ ...items[i], index: i }).catch(fail);
    else if (act === "remove") {
      items.splice(i, 1);
      draft = null;
      render();
      changed();
    } else {
      if (act === "use") {
        const { src, zoom: z, px, py, index } = draft;
        const item = { src, zoom: z, px, py, data: exportDraft() };
        if (index < 0) items.push(item);
        else items[index] = item;
        changed();
      }
      draft = null;
      render();
      nextInQueue();
    }
  });

  return {
    pick: () => input.click(),
    set(list) {
      session++;
      items = list.map((data) => ({ data, src: data, zoom: 1, px: 0.5, py: 0.5 }));
      queue = [];
      draft = null;
      render();
    },
    list: () => items.map((p) => p.data),
    busy: () => !!draft,
  };
}

function roomCard(r) {
  const st = statusOf(r);
  const cap = capacityOf(r);
  const occ = occupantsOf(r);
  const decks = decksOf(r);
  const isDouble = r.bedType === "double";
  const bedText = isDouble ? `${decks} double deck${decks === 1 ? "" : "s"}` : "Single bed";
  const id = esc(r.id);

  const people = tenantsOf(r);
  const tenantLine = `<div class="room-tenant-line">${ICON.people}<span class="rtl-name">${
    people.length ? esc(people.map((t) => (t.reserved ? `${t.name} (reserved)` : t.name)).join(", ")) : "No tenant yet"
  }</span><span class="rtl-open">View</span></div>`;

  const statusButtons = Object.keys(STATUS)
    .map(
      (k) =>
        `<button type="button" class="status-btn ${k}${k === st ? " active" : ""}" data-action="set-status" data-id="${id}" data-status="${k}">${STATUS[k].btn}</button>`
    )
    .join("");

  const cover = photosOf(r)[0];

  return `
    <article class="room-card clickable" data-room="${id}" tabindex="0" title="Click to see the room">
      ${cover ? `<img class="room-cover" src="${esc(cover)}" alt="Picture of ${esc(r.name)}" />` : ""}
      <div class="room-top">
        <h3>${esc(r.name)}</h3>
        <span class="badge ${st}">${esc(makeLabel(st, occ, cap))}</span>
      </div>
      <ul class="room-meta">
        <li>${ICON.floor}${esc(floorName(r.floor))}</li>
        <li>${isDouble ? ICON.deck : ICON.bed}${esc(bedText)}</li>
        <li>${ICON.people}Capacity: ${cap} ${cap === 1 ? "person" : "persons"}</li>
        <li>${ICON.card}${Number(r.rent) > 0 ? `Rent: ${peso(r.rent)}/month` : "Rent: not set"}</li>
      </ul>
      ${tenantLine}
      <div class="status-group" role="group" aria-label="Set room status">${statusButtons}</div>
      <button type="button" class="remove-btn" data-action="remove-room" data-id="${id}">${ICON.trash}Remove room</button>
    </article>`;
}

function tenantsOf(r) {
  if (Array.isArray(r.tenants) && r.tenants.length) {
    return r.tenants
      .filter((t) => t && (t.uid || t.name))
      .map((t) => ({ uid: t.uid || null, name: t.name || "Tenant", ...(t.reserved ? { reserved: true } : {}) }));
  }
  if (r.reservedFor || r.reservedUserId) return [{ uid: r.reservedUserId || null, name: r.reservedFor || "Tenant" }];
  return [];
}
const tenantKey = (t) => t.uid || t.name;

function planRemoval(r, key) {
  const left = tenantsOf(r).filter((t) => tenantKey(t) !== key);
  const st = statusOf(r);
  const cap = capacityOf(r);
  const occ = st === "maintenance" ? 0 : Math.max(left.length, occupantsOf(r) - 1);
  const held = st === "reserved" && !tenantsOf(r).some((t) => t.reserved) && left.length;
  const status = st === "maintenance" || held ? st : left.some((t) => t.reserved) ? "reserved" : fillStatus(occ, cap);
  return { left, status, occ, cap };
}

let tenantRoomId = "";

function renderTenantModal() {
  const modal = $("#tenantModal");
  if (modal.hidden) return;
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (!r) return closeModal(modal);
  const st = statusOf(r);
  const cap = capacityOf(r);
  const occ = occupantsOf(r);
  $("#tenantTitle").textContent = r.name;
  $("#tenantSub").innerHTML = `${esc(floorName(r.floor))} &bull; <span class="badge ${st}">${esc(makeLabel(st, occ, cap))}</span>`;
  const list = tenantsOf(r);
  $("#tenantList").innerHTML = list.length
    ? `<div class="tenant-list">${list
        .map((t) => {
          const u = t.uid ? state.users.find((x) => (x.uid || x.id) === t.uid) : null;
          const sub = u ? [u.email, u.mobile].filter(Boolean).join(" · ") : "";
          return `<div class="tenant-row">
            <div class="avatar-initial">${esc(initials(t.name))}</div>
            <div class="tenant-info"><div class="tenant-name">${esc(t.name)}${t.reserved ? ' <span class="badge reserved">Reserved</span>' : ""}</div>${sub ? `<div class="tenant-sub">${esc(sub)}</div>` : ""}</div>
            <button class="btn btn-reject btn-sm" type="button" data-action="remove-tenant" data-id="${esc(r.id)}" data-key="${esc(tenantKey(t))}">Remove</button>
          </div>`;
        })
        .join("")}</div>`
    : `<p class="tenant-empty">${
        st === "maintenance" ? "This room is under maintenance." : st === "available" ? "Nobody is staying in this room." : "No tenant is recorded for this room."
      }</p>`;
  renderTenantPick(r);
  renderRoomDetails(r);
}

let galleryIndex = 0;

function renderRoomDetails(r) {
  const photos = photosOf(r);
  galleryIndex = Math.min(galleryIndex, Math.max(0, photos.length - 1));
  $("#roomGallery").innerHTML = photos.length
    ? `<img class="gallery-main" src="${esc(photos[galleryIndex])}" alt="Picture ${galleryIndex + 1} of ${esc(r.name)}" />` +
      (photos.length > 1
        ? `<div class="gallery-thumbs">${photos
            .map((p, i) => `<button type="button" data-thumb="${i}" class="${i === galleryIndex ? "active" : ""}" aria-label="Show picture ${i + 1}"><img src="${esc(p)}" alt="" /></button>`)
            .join("")}</div>`
        : "")
    : `<button type="button" class="tenant-empty gallery-add" data-add-photo>No pictures yet. Click to add.</button>`;
  $("#editPhotosBtn").hidden = !photos.length;
  const cap = capacityOf(r);
  const decks = decksOf(r);
  const info = [
    ["Floor", floorName(r.floor)],
    ["Bed type", r.bedType === "double" ? `${decks} double deck${decks === 1 ? "" : "s"}` : "Single bed"],
    ["Capacity", `${cap} ${cap === 1 ? "person" : "persons"}`],
    ["Beds left", statusOf(r) === "maintenance" ? 0 : cap - occupantsOf(r)],
    ["Monthly rent", Number(r.rent) > 0 ? peso(r.rent) : "Not set"],
  ];
  $("#roomInfo").innerHTML = info.map(([label, value]) => `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join("");
}

const editForm = $("#editRoomForm");

function closeRoomEdit() {
  editForm.hidden = true;
  $("#roomInfo").hidden = false;
  $("#editRoomBtn").hidden = false;
  $("#editError").hidden = true;
}

function syncEditForm() {
  const double = $("#editBed").value === "double";
  $("#editDeckField").hidden = !double;
  const decks = Math.floor(Number($("#editDecks").value)) || 0;
  const cap = double ? decks * 2 : 1;
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  const left = r ? Math.max(0, cap - Math.max(Number(r.occupants) || 0, tenantsOf(r).length)) : 0;
  $("#editHint").textContent = `Capacity: ${cap} ${cap === 1 ? "person" : "persons"} · Beds left: ${left}`;
}

$("#editRoomBtn").addEventListener("click", () => {
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (!r) return;
  $("#editFloor").value = String(r.floor);
  $("#editBed").value = r.bedType === "double" ? "double" : "single";
  $("#editDecks").value = r.bedType === "double" ? decksOf(r) : 1;
  $("#editRent").value = Number(r.rent) > 0 ? r.rent : "";
  syncEditForm();
  editForm.hidden = false;
  $("#roomInfo").hidden = true;
  $("#editRoomBtn").hidden = true;
  $("#editFloor").focus();
});

editForm.addEventListener("input", () => {
  $("#editError").hidden = true;
  syncEditForm();
});
$("#editCancel").addEventListener("click", closeRoomEdit);

editForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (!r) return;
  const err = $("#editError");
  const showErr = (m) => { err.textContent = m; err.hidden = false; };
  err.hidden = true;

  const floor = Number($("#editFloor").value);
  const bedType = $("#editBed").value;
  const deckCount = bedType === "double" ? Math.floor(Number($("#editDecks").value)) : 0;
  if (bedType === "double" && !(deckCount >= 1 && deckCount <= MAX_DECKS))
    return showErr(`Number of double decks must be between 1 and ${MAX_DECKS}.`);
  const rent = Math.round(Number($("#editRent").value) * 100) / 100;
  if (!(rent > 0)) return showErr("Enter the monthly rent for this room.");

  const capacity = bedType === "double" ? deckCount * 2 : 1;
  const staying = Math.max(Number(r.occupants) || 0, tenantsOf(r).length);
  if (staying > capacity)
    return showErr(`${staying} persons are in this room. Remove a tenant first or add more beds.`);

  const next = { ...r, floor, bedType, deckCount, capacity, rent };
  const status = statusOf(next);
  const btn = $("#editSave");
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "rooms", r.id), {
      floor, bedType, deckCount, capacity, rent, status,
      statusLabel: makeLabel(status, occupantsOf(next), capacity),
      updatedAt: serverTimestamp(),
    });
    closeRoomEdit();
    toast("Room details saved.", "success");
  } catch (error) {
    showErr(error.code === "permission-denied" ? "Permission denied. Check your Firestore rules." : error.message);
  } finally {
    btn.disabled = false;
  }
});

const newPhotos = createPhotoField($("#roomPhotos"));
const editPhotos = createPhotoField($("#detailPhotos"), async (photos) => {
  try {
    await updateDoc(doc(db, "rooms", tenantRoomId), { photos, updatedAt: serverTimestamp() });
    toast("Pictures saved.", "success");
  } catch (err) {
    fail(err);
  }
});

$("#editPhotosBtn").addEventListener("click", () => {
  const box = $("#detailPhotos");
  box.hidden = !box.hidden;
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (!box.hidden && r) editPhotos.set(photosOf(r));
});

$("#roomGallery").addEventListener("click", (e) => {
  const thumb = e.target.closest("[data-thumb]");
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (e.target.closest("[data-add-photo]") && r) {
    editPhotos.set(photosOf(r));
    return editPhotos.pick();
  }
  if (!thumb || !r) return;
  galleryIndex = Number(thumb.dataset.thumb);
  renderRoomDetails(r);
});

const pendingFor = (roomId) =>
  state.reservations.filter((x) => isPending(x) && x.roomId === roomId).sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
const roomOfUser = (uid) => state.rooms.find((r) => tenantsOf(r).some((t) => t.uid === uid));

function renderTenantPick(r) {
  const open = statusOf(r) !== "maintenance" && occupantsOf(r) < capacityOf(r);
  $("#tenantAddBtn").hidden = !open;
  if (!open) $("#tenantAdd").hidden = true;
  const sel = $("#tenantPick");
  const prev = sel.value;
  const asked = new Set(pendingFor(r.id).map((x) => x.userId));
  const people = state.users
    .filter((u) => u.role !== "admin" && !roomOfUser(uidOf(u)))
    .sort((a, b) => Number(asked.has(uidOf(b))) - Number(asked.has(uidOf(a))) || String(displayName(a)).localeCompare(String(displayName(b))));
  sel.innerHTML =
    `<option value="">${people.length ? "Select a tenant…" : "No tenant without a room"}</option>` +
    people.map((u) => `<option value="${esc(uidOf(u))}">${esc(displayName(u))}${asked.has(uidOf(u)) ? " (requested this room)" : ""}</option>`).join("");
  if (prev && people.some((u) => uidOf(u) === prev)) sel.value = prev;
}

$("#tenantAddBtn").addEventListener("click", () => {
  $("#tenantAdd").hidden = !$("#tenantAdd").hidden;
  if (!$("#tenantAdd").hidden) $("#tenantPick").focus();
});

async function assignRoom(roomId, { added, requests, moveIn = false }) {
  let result = [];
  await runTransaction(db, async (tx) => {
    const roomRef = doc(db, "rooms", roomId);
    const snap = await tx.get(roomRef);
    if (!snap.exists()) throw new Error("That room no longer exists.");
    const open = [];
    for (const rv of requests) {
      const found = await tx.get(doc(db, "reservations", rv.id));
      if (found.exists() && isPending(found.data())) open.push(rv);
    }
    const fresh = snap.data();
    const roomName = fresh.name || "the room";
    const cap = capacityOf(fresh);
    if (statusOf(fresh) === "maintenance") throw new Error(`${roomName} is under maintenance.`);
    let occ = occupantsOf(fresh);
    const moved = tenantsOf(fresh).filter((t) => moveIn && t.reserved);
    const people = tenantsOf(fresh).map((t) => (moveIn ? { uid: t.uid, name: t.name } : t));
    const joined = [];
    for (const person of added) {
      if (people.some((t) => t.uid === person.uid) || occ >= cap) continue;
      people.push(person);
      joined.push(person);
      occ++;
    }
    if (!joined.length && !moved.length) throw new Error(`${roomName} is already full.`);
    const status = people.some((t) => t.reserved) ? "reserved" : fillStatus(occ, cap);
    tx.update(roomRef, {
      tenants: people,
      occupants: occ,
      status,
      statusLabel: makeLabel(status, occ, cap),
      reservedFor: null,
      reservedUserId: null,
      updatedAt: serverTimestamp(),
    });
    result = [...moved, ...joined];
    for (const person of result) {
      const theirs = person.reserved ? [] : open.filter((rv) => rv.userId === person.uid);
      theirs.forEach((rv) =>
        tx.update(doc(db, "reservations", rv.id), { status: "confirmed", handledAt: serverTimestamp(), handledBy: adminEmail })
      );
      queueNotification(
        tx, person.uid,
        person.reserved ? "Room reserved" : "Reservation confirmed",
        person.reserved ? `${roomName} has been reserved for you.` : `You are now assigned to ${roomName}.`,
        "reservation"
      );
    }
  });
  return result;
}

async function addTenant(roomId, reserved) {
  const uid = $("#tenantPick").value;
  const user = state.users.find((u) => uidOf(u) === uid);
  if (!user) return toast("Select a tenant first.", "error");
  const other = roomOfUser(uid);
  if (other) return toast(`${displayName(user)} already stays in ${other.name}.`, "error");
  const person = { uid, name: displayName(user), ...(reserved ? { reserved: true } : {}) };
  await assignRoom(roomId, { added: [person], requests: pendingFor(roomId).filter((x) => x.userId === uid) });
  $("#tenantAdd").hidden = true;
  toast(`${person.name} ${reserved ? "reserved" : "added"}.`, "success");
}

function openTenantModal(id) {
  tenantRoomId = id;
  $("#tenantAdd").hidden = true;
  $("#tenantPick").value = "";
  $("#detailPhotos").hidden = true;
  closeRoomEdit();
  editPhotos.set([]);
  galleryIndex = 0;
  openModal($("#tenantModal"));
  renderTenantModal();
}

async function removeTenant(roomId, key) {
  const r = state.rooms.find((x) => x.id === roomId);
  if (!r) return;
  const person = tenantsOf(r).find((t) => tenantKey(t) === key);
  if (!person) return;
  const plan = planRemoval(r, key);
  const ok = await confirmDialog({
    title: `Remove ${person.name}?`,
    text: `${person.name} will be removed from ${r.name}. The room will show as ${STATUS[plan.status].badge.toLowerCase()} and the tenant's screen will update.`,
    okLabel: "Remove tenant",
    danger: true,
  });
  if (!ok) return;
  await updateDoc(doc(db, "rooms", roomId), {
    tenants: plan.left,
    status: plan.status,
    occupants: plan.occ,
    statusLabel: makeLabel(plan.status, plan.occ, plan.cap),
    reservedFor: null,
    reservedUserId: null,
    updatedAt: serverTimestamp(),
  });
  toast(`${person.name} removed from ${r.name}.`, "success");
}

$("#roomGrid").addEventListener("click", (e) => {
  if (e.target.closest("button")) return;
  const card = e.target.closest(".room-card[data-room]");
  if (card) openTenantModal(card.dataset.room);
});
$("#roomGrid").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const card = e.target.closest(".room-card[data-room]");
  if (!card || e.target !== card) return;
  e.preventDefault();
  openTenantModal(card.dataset.room);
});

function renderRooms() {
  const list = sortedRooms().filter((r) => floorFilter === "all" || String(r.floor) === floorFilter);

  $("#roomGrid").innerHTML = list.length
    ? list.map(roomCard).join("")
    : state.rooms.length
      ? emptyRow("No rooms on this floor", "Pick another floor or add a new room.", ICON.room)
      : emptyRow("No rooms yet", 'Click "Add Room" to create your first room.', ICON.room);

  renderBillRooms();
}

function renderStats() {
  const counts = { available: 0, occupied: 0, reserved: 0, maintenance: 0 };
  state.rooms.forEach((r) => counts[statusOf(r)]++);
  $("#roomStats").innerHTML =
    statCard("Total rooms", state.rooms.length) +
    statCard("Available", counts.available, "available") +
    statCard("Occupied", counts.occupied, "occupied") +
    statCard("Reserved", counts.reserved, "reserved") +
    statCard("Maintenance", counts.maintenance, "maintenance");
}

async function setStatus(id, status) {
  const r = state.rooms.find((x) => x.id === id);
  if (!r || !STATUS[status] || statusOf(r) === status) return;
  const cap = capacityOf(r);
  const people = tenantsOf(r);
  if (status === "occupied") {
    const requests = pendingFor(id);
    const added = requests
      .filter((x) => x.userId && !roomOfUser(x.userId))
      .map((x) => ({ uid: x.userId, name: x.userName || x.userEmail || "Tenant" }));
    if (added.length || people.some((t) => t.reserved)) {
      const done = await assignRoom(id, { added, requests, moveIn: true });
      return toast(`${done.map((t) => t.name).join(", ")} now staying in ${r.name}.`, "success");
    }
  }
  const clears = status === "available" || status === "maintenance";
  if (clears && occupantsOf(r) > 0) {
    const names = people.map((t) => t.name).join(", ");
    const ok = await confirmDialog({
      title: `Empty ${r.name}?`,
      text: `This removes ${names || "all occupants"} from the room and marks it as ${STATUS[status].badge.toLowerCase()}.`,
      okLabel: "Empty room",
      danger: true,
    });
    if (!ok) return;
  }
  const occ = clears ? 0 : status === "occupied" ? cap : occupantsOf(r);
  await updateDoc(doc(db, "rooms", id), {
    status,
    occupants: occ,
    statusLabel: makeLabel(status, occ, cap),
    reservedFor: null,
    reservedUserId: null,
    tenants: clears ? [] : people,
    updatedAt: serverTimestamp(),
  });
  toast(`${r.name} marked as ${STATUS[status].badge.toLowerCase()}.`, "success");
}

async function removeRoom(id) {
  const r = state.rooms.find((x) => x.id === id);
  if (!r) return;
  const st = statusOf(r);
  const count = occupantsOf(r);
  const warn = count ? ` ${count} ${count === 1 ? "person is" : "people are"} staying in it.` : st === "reserved" ? " It is currently reserved." : "";
  const ok = await confirmDialog({
    title: `Remove ${r.name}?`,
    text: `This permanently deletes the room.${warn} This can't be undone.`,
    okLabel: "Remove room",
    danger: true,
  });
  if (!ok) return;
  await deleteDoc(doc(db, "rooms", id));
  toast(`${r.name} removed.`, "success");
}

$("#floorFilter").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  floorFilter = chip.dataset.floor;
  $$(".chip", $("#floorFilter")).forEach((c) => c.classList.toggle("active", c === chip));
  renderRooms();
});

const roomForm = $("#roomForm");
function syncRoomForm() {
  const double = roomForm.elements.bedType.value === "double";
  $("#deckField").hidden = !double;
  const decks = Math.min(MAX_DECKS, Math.max(1, Math.floor(Number($("#deckCount").value) || 1)));
  const capacity = double ? decks * 2 : 1;
  $("#capacityHint").textContent = `Capacity: ${capacity} ${capacity === 1 ? "person" : "persons"}`;
}
$("#addRoomBtn").addEventListener("click", () => {
  roomForm.reset();
  newPhotos.set([]);
  $("#roomError").hidden = true;
  syncRoomForm();
  openModal($("#roomModal"));
  setTimeout(() => $("#roomName").focus(), 50);
});
roomForm.addEventListener("change", syncRoomForm);
$("#deckCount").addEventListener("input", syncRoomForm);
roomForm.addEventListener("click", (e) => {
  const b = e.target.closest("[data-step]");
  if (!b) return;
  const input = $("#deckCount");
  const next = (Number(input.value) || 1) + Number(b.dataset.step);
  input.value = Math.min(MAX_DECKS, Math.max(1, next));
  syncRoomForm();
});

roomForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#roomError");
  const showErr = (m) => { err.textContent = m; err.hidden = false; };
  err.hidden = true;

  const name = $("#roomName").value.trim().replace(/\s+/g, " ");
  const floor = Number(roomForm.elements.floor.value);
  const bedType = roomForm.elements.bedType.value;
  const deckCount = bedType === "double" ? Math.floor(Number($("#deckCount").value)) : 0;

  if (!name) return showErr("Please enter a room name.");
  if (state.rooms.some((r) => String(r.name).toLowerCase() === name.toLowerCase()))
    return showErr(`A room named "${name}" already exists.`);
  if (![1, MAX_FLOOR].includes(floor)) return showErr(`Floor must be 1st or ${MAX_FLOOR === 2 ? "2nd" : MAX_FLOOR} only.`);
  if (bedType === "double" && !(deckCount >= 1 && deckCount <= MAX_DECKS))
    return showErr(`Number of double decks must be between 1 and ${MAX_DECKS}.`);

  const rent = Math.round(Number($("#roomRent").value) * 100) / 100;
  if (!(rent > 0)) return showErr("Enter the monthly rent for this room.");

  if (newPhotos.busy()) return showErr('Press "Use photo" or "Cancel" on the picture first.');

  const capacity = bedType === "double" ? deckCount * 2 : 1;
  const btn = $("#roomSubmit");
  btn.disabled = true;
  try {
    await addDoc(collection(db, "rooms"), {
      name, floor, bedType, deckCount, capacity, rent,
      photos: newPhotos.list(),
      occupants: 0, status: "available", statusLabel: "Available",
      reservedFor: null, reservedUserId: null,
      createdAt: serverTimestamp(),
    });
    closeModal($("#roomModal"));
    toast(`${name} added.`, "success");
  } catch (error) {
    showErr(error.code === "permission-denied" ? "Permission denied. Check your Firestore rules." : error.message);
  } finally {
    btn.disabled = false;
  }
});

function reservationItem(rv) {
  const room = state.rooms.find((r) => r.id === rv.roomId);
  const roomName = rv.roomName || room?.name || "a room";
  const roomState = room
    ? makeLabel(statusOf(room), occupantsOf(room), capacityOf(room))
    : "Room removed";
  const who = rv.userName || rv.userEmail || "Unknown user";
  const id = esc(rv.id);
  return `
    <div class="req-item">
      <div class="avatar-initial">${esc(initials(who))}</div>
      <div class="req-main">
        <div class="req-title"><strong>${esc(who)}</strong><span class="badge pending">Pending</span></div>
        <span class="req-sub">wants to reserve <strong>${esc(roomName)}</strong> · ${esc(fmtDate(rv.createdAt))}</span>
        ${rv.message ? `<p class="req-desc">${esc(rv.message)}</p>` : ""}
        <span class="req-meta">Room status: ${esc(roomState)}${rv.moveInDate ? ` · Move-in: ${esc(rv.moveInDate)}` : ""}</span>
      </div>
      <div class="req-actions">
        <button class="btn btn-success btn-sm" type="button" data-action="confirm-reservation" data-id="${id}">Confirm</button>
        <button class="btn btn-reject btn-sm" type="button" data-action="reject-reservation" data-id="${id}">Reject</button>
      </div>
    </div>`;
}

function renderReservations() {
  const pending = state.reservations.filter(isPending).sort((a, b) => toMs(a.createdAt) - toMs(b.createdAt));
  $("#reservationCount").textContent = pending.length;
  $("#reservationList").innerHTML = pending.length
    ? pending.map(reservationItem).join("")
    : emptyRow("No pending reservations", "When a tenant reserves a room, it will show up here.");
  updateBadges();
}

async function decideReservation(id, decision) {
  const rv = state.reservations.find((x) => x.id === id);
  if (!rv) return;
  const room = state.rooms.find((r) => r.id === rv.roomId);
  const who = rv.userName || rv.userEmail || "this tenant";

  if (decision === "confirmed") {
    if (!room) return toast("That room no longer exists. You can reject this request.", "error");
    const other = rv.userId && state.rooms.find((x) => x.id !== room.id && tenantsOf(x).some((t) => t.uid === rv.userId));
    if (other) return toast(`${who} already stays in ${other.name}. Remove them there first.`, "error");
  } else {
    const ok = await confirmDialog({
      title: "Reject reservation?",
      text: `${who}'s reservation request will be rejected and they will be notified.`,
      okLabel: "Reject",
      danger: true,
    });
    if (!ok) return;
  }

  const roomName = rv.roomName || room?.name || "the room";
  const reservationRef = doc(db, "reservations", id);
  await runTransaction(db, async (tx) => {
    const request = await tx.get(reservationRef);
    if (!request.exists() || !isPending(request.data())) throw new Error("This request was already handled.");

    if (decision === "confirmed") {
      const roomRef = doc(db, "rooms", room.id);
      const snap = await tx.get(roomRef);
      if (!snap.exists()) throw new Error("That room no longer exists.");
      const fresh = snap.data();
      const people = tenantsOf(fresh);
      const cap = capacityOf(fresh);
      const living = rv.userId && people.some((t) => t.uid === rv.userId);
      const blocked = statusOf(fresh);
      if (living && people.some((t) => t.uid === rv.userId && t.reserved)) {
        const next = people.map((t) => (t.uid === rv.userId ? { uid: t.uid, name: t.name } : t));
        const occ = occupantsOf(fresh);
        const status = next.some((t) => t.reserved) ? "reserved" : fillStatus(occ, cap);
        tx.update(roomRef, { tenants: next, occupants: occ, status, statusLabel: makeLabel(status, occ, cap), updatedAt: serverTimestamp() });
      }
      if (!living) {
        if (blocked === "maintenance" || blocked === "reserved")
          throw new Error(`${roomName} is ${STATUS[blocked].badge.toLowerCase()}.`);
        if (occupantsOf(fresh) >= cap) throw new Error(`${roomName} is already full.`);
        const occ = occupantsOf(fresh) + 1;
        const status = fillStatus(occ, cap);
        tx.update(roomRef, {
          tenants: [...people, { uid: rv.userId || null, name: rv.userName || rv.userEmail || "Tenant" }],
          occupants: occ,
          status,
          statusLabel: makeLabel(status, occ, cap),
          reservedFor: null,
          reservedUserId: null,
          updatedAt: serverTimestamp(),
        });
      }
    }

    tx.update(reservationRef, { status: decision, handledAt: serverTimestamp(), handledBy: adminEmail });
    queueNotification(
      tx, rv.userId,
      decision === "confirmed" ? "Reservation confirmed" : "Reservation rejected",
      decision === "confirmed"
        ? `Your reservation for ${roomName} has been confirmed.`
        : `Your reservation request for ${roomName} was not approved.`,
      "reservation", { reservationId: id }
    );
  });
  toast(decision === "confirmed" ? "Reservation confirmed." : "Reservation rejected.", "success");
}

const PRIORITY_RANK = { urgent: 0, high: 1, normal: 2, low: 3 };
const TRIAGE_BATCH_LIMIT = 15;
const triageBusy = new Set();
const triageSeen = new Set();
const triageQueue = [];
let triageRunning = false;
let triageWarned = false;

function aiBlock(r, busy) {
  if (r.aiCategory) {
    const priority = PRIORITY_RANK[r.aiPriority] === undefined ? "normal" : r.aiPriority;
    const label = CATEGORY_LABELS[r.aiCategory] || cap1(String(r.aiCategory));
    return `<div class="ai-row"><span class="badge ${priority}">${cap1(priority)} priority</span><span class="tag">${esc(label)}</span></div>${r.aiSummary ? `<div class="ai-report">${ICON.spark}<div><span class="ai-report-label">AI Summary</span><p>${esc(r.aiSummary)}</p></div></div>` : ""}`;
  }
  return busy ? `<span class="req-meta ai-wait">Sorting with AI…</span>` : "";
}

function repairItem(r) {
  const who = r.userName || r.userEmail || "Unknown user";
  const title = r.title || r.issue || r.category || "Repair request";
  const desc = r.description || r.details || "";
  const id = esc(r.id);
  return `
    <div class="req-item">
      <div class="avatar-initial">${esc(initials(who))}</div>
      <div class="req-main">
        <div class="req-title"><strong>${esc(title)}</strong></div>
        <span class="req-sub">${esc(who)}${r.roomName ? ` · ${esc(r.roomName)}` : ""} · ${esc(fmtDate(r.createdAt))}</span>
        ${aiBlock(r, triageBusy.has(r.id))}
        ${desc && !r.aiSummary ? `<p class="req-desc">${esc(desc)}</p>` : ""}
      </div>
      <div class="req-actions">
        <button class="btn btn-success btn-sm" type="button" data-action="confirm-repair" data-id="${id}">Confirm</button>
        <button class="btn btn-reject btn-sm" type="button" data-action="reject-repair" data-id="${id}">Reject</button>
      </div>
    </div>`;
}

function renderRepairs() {
  const rank = (r) => PRIORITY_RANK[r.aiPriority] ?? 1.5;
  const pending = state.repairs
    .filter(isPending)
    .sort((a, b) => rank(a) - rank(b) || toMs(a.createdAt) - toMs(b.createdAt));

  $("#repairCount").textContent = pending.length;
  $("#repairList").innerHTML = pending.length
    ? pending.map(repairItem).join("")
    : emptyRow("No pending requests", "New repair requests from tenants will appear here.", ICON.inbox);
  updateBadges();
}

async function decideRepair(id, decision) {
  const r = state.repairs.find((x) => x.id === id);
  if (!r) return;
  if (decision === "rejected") {
    const ok = await confirmDialog({
      title: "Reject repair request?",
      text: "It will move to Request History and the tenant will be notified.",
      okLabel: "Reject",
      danger: true,
    });
    if (!ok) return;
  }
  const title = r.title || r.issue || "repair request";
  const batch = writeBatch(db);
  batch.update(doc(db, "repairRequests", id), { status: decision, handledAt: serverTimestamp(), handledBy: adminEmail });
  queueNotification(
    batch, r.userId,
    decision === "confirmed" ? "Repair request confirmed" : "Repair request rejected",
    decision === "confirmed"
      ? `Your request "${title}" has been confirmed. We'll take care of it soon.`
      : `Your request "${title}" could not be approved.`,
    "repair", { repairId: id }
  );
  await batch.commit();
  toast(decision === "confirmed" ? "Request confirmed. Moved to history." : "Request rejected. Moved to history.", "success");
}

function queueTriage() {
  state.repairs
    .filter((r) => isPending(r) && !r.aiCategory && !triageSeen.has(r.id))
    .slice(0, TRIAGE_BATCH_LIMIT)
    .forEach((r) => {
      triageSeen.add(r.id);
      triageBusy.add(r.id);
      triageQueue.push(r.id);
    });
  if (triageQueue.length && !triageRunning) runTriage();
}

async function runTriage() {
  triageRunning = true;
  while (triageQueue.length) {
    const id = triageQueue.shift();
    try {
      const r = state.repairs.find((x) => x.id === id);
      if (!r || !isPending(r) || r.aiCategory) continue;
      const out = await triageRepair({
        title: r.title || r.issue || r.category,
        description: r.description || r.details,
        roomName: r.roomName,
      });
      await updateDoc(doc(db, "repairRequests", id), {
        aiCategory: out.category,
        aiPriority: out.priority,
        aiSummary: out.summary,
        aiTriagedAt: serverTimestamp(),
      });
    } catch (err) {
      console.error(err);
      if (!triageWarned) {
        triageWarned = true;
        toast(explainAiError(err), "error");
      }
    } finally {
      triageBusy.delete(id);
      renderRepairs();
    }
  }
  triageRunning = false;
}

function updateBadges() {
  const setCount = (sel, n) => { const el = $(sel); el.textContent = n; el.hidden = n === 0; };
  setCount("#countRooms", state.reservations.filter(isPending).length);
  setCount("#countRepairs", state.repairs.filter(isPending).length);
}

const ALL = "__all__";

const tplFor = (uid) => state.templates.find((t) => t.id === uid || t.userId === uid);
const tplMonth = (m) => {
  const [y, mo] = String(m).split("-").map(Number);
  return y && mo ? new Date(y, mo - 1, 1).toLocaleDateString("en-PH", { month: "long", year: "numeric" }) : "";
};

const BILL_LABELS = { rent: "Rent", water: "Water", electricity: "Electricity", other: "Other charges" };
function allMessage(first, items, total, dueText) {
  const bullets = Object.entries(items)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `* ${BILL_LABELS[k]}: ${peso(v)}`);
  return [
    `Hi ${first || "there"},`, "", "Your new bill is ready.", "", ...bullets, "",
    `Total: ${peso(total)}`, `Due date: ${dueText}`, "", "Please pay by the due date. Thank you!",
  ].join("\n");
}

const sortedRooms = () =>
  [...state.rooms].sort((a, b) => (a.floor - b.floor) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));

function renderBillRooms() {
  const sel = $("#billRoom");
  const prev = sel.value;
  const list = sortedRooms();
  sel.innerHTML = `<option value="">All rooms</option>` + list.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  if (prev && list.some((r) => r.id === prev)) sel.value = prev;
}

function renderUserSelect() {
  const sel = $("#billUser");
  const prev = sel.value;
  const room = state.rooms.find((r) => r.id === $("#billRoom").value);
  const ids = room ? new Set(tenantsOf(room).map((t) => t.uid).filter(Boolean)) : null;
  const tenants = state.users
    .filter((u) => u.role !== "admin" && (!ids || ids.has(uidOf(u))))
    .sort((a, b) => String(displayName(a)).localeCompare(String(displayName(b))));
  sel.innerHTML =
    `<option value="">${tenants.length ? "Select a tenant…" : room ? "No tenants in this room" : "No tenants found"}</option>` +
    (tenants.length ? `<option value="${ALL}">Apply to all</option>` : "") +
    tenants
      .map((u) => {
        const name = displayName(u);
        const extra = u.email && name !== u.email ? ` — ${u.email}` : "";
        return `<option value="${esc(uidOf(u))}">${esc(name + extra)}</option>`;
      })
      .join("");
  sel.value = prev && [...sel.options].some((o) => o.value === prev) ? prev : "";
}

createDatePicker($("#annDate"));
createTimePicker($("#annTime"));

const readyTemplates = () => {
  const roomId = $("#billRoom").value;
  return state.templates.filter((t) => t.userId && !t.sent && Number(t.total) > 0 && (!roomId || t.roomId === roomId));
};

const billItems = (t) => ({
  rent: Number(t.rent) || 0,
  water: Number(t.water) || 0,
  electricity: Number(t.electricity) || 0,
  other: Number(t.other) || 0,
});

function currentBill() {
  const t = tplFor($("#billUser").value);
  if (!t) return null;
  const items = billItems(t);
  const total = Math.round((Number(t.total) || Object.values(items).reduce((n, v) => n + v, 0)) * 100) / 100;
  return { t, items, total, dueDate: t.dueDate || "", note: t.note || "", roomName: t.roomName || "" };
}

function setAllMode(on) {
  $("#billMsgField").hidden = on;
  $("#billAllList").hidden = !on;
  if (on) $("#billBreakdown").hidden = true;
  $("#billSubmitText").textContent = on ? "Send to all" : "Send Bill & Notify";
}

function renderAllSummary() {
  const hint = $("#billHint");
  const list = readyTemplates().sort(
    (a, b) => String(a.roomName).localeCompare(String(b.roomName), undefined, { numeric: true }) || String(a.userName).localeCompare(String(b.userName))
  );
  const sum = list.reduce((n, t) => n + (Number(t.total) || 0), 0);
  const room = state.rooms.find((r) => r.id === $("#billRoom").value);
  $("#billTotal").textContent = peso(sum);
  $("#billSubmitText").textContent = list.length ? `Send to all (${list.length})` : "Send to all";
  $("#billAllList").innerHTML = list.length
    ? list.map((t) => `<div class="all-row"><span>${esc(t.userName || "Tenant")}<small>${esc(t.roomName || "No room")}</small></span><strong>${esc(peso(t.total))}</strong></div>`).join("")
    : "";
  $("#billAllList").hidden = !list.length;
  hint.textContent = list.length
    ? `${list.length} saved bill${list.length === 1 ? "" : "s"} ready${room ? ` in ${room.name}` : ""}. Each tenant gets their own amounts and due date from Meter Bill Setup.`
    : "Nothing is ready to send. Save the tenants' bills in Meter Bill Setup first.";
  hint.hidden = false;
}

function renderBreakdown(b) {
  const line = (label, value) => `<div class="calc-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const month = tplMonth(b.t.month);
  $("#billBreakdown").innerHTML =
    (month ? line("Month", month) : "") +
    (b.roomName ? line("Room", b.roomName) : "") +
    (b.items.rent > 0 ? line("Rent", peso(b.items.rent)) : "") +
    (b.items.water > 0 ? line("Water", peso(b.items.water)) : "") +
    (b.items.electricity > 0 ? line("Electricity", peso(b.items.electricity)) : "") +
    (b.items.other > 0 ? line("Other", peso(b.items.other)) : "") +
    line("Due date", b.dueDate ? fmtDay(b.dueDate) : "Not set");
  $("#billBreakdown").hidden = false;
}

function autofillBill(resetMessage = false) {
  const hint = $("#billHint");
  const warn = $("#billWarn");
  const uid = $("#billUser").value;
  setAllMode(uid === ALL);
  if (uid === ALL) { renderAllSummary(); warn.hidden = true; return; }
  $("#billBreakdown").hidden = true;
  if (resetMessage) $("#billMessage").value = "";
  if (!uid) {
    hint.hidden = true;
    warn.hidden = true;
    $("#billTotal").textContent = peso(0);
    return;
  }

  const existingBills = state.bills.filter((bill) => bill.userId === uid && bill.status === "unpaid");
  if (existingBills.length > 0) {
    const count = existingBills.length;
    const plural = count === 1 ? "" : "s";
    warn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 3.3 2 12l8.3 8.7a2 2 0 0 0 2.8 0L22 12 13.7 3.3a2 2 0 0 0-2.8 0z"/></svg><span>This tenant already has ${count} unpaid bill${plural}. Sending another may be a duplicate.</span>`;
    warn.hidden = false;
  } else {
    warn.hidden = true;
  }

  const b = currentBill();
  if (!b) {
    hint.textContent = "No saved bill for this tenant yet. Set it up in Meter Bill Setup first.";
    hint.hidden = false;
    $("#billTotal").textContent = peso(0);
    return;
  }
  if (!$("#billRoom").value && b.t.roomId) {
    const room = state.rooms.find((r) => r.id === b.t.roomId);
    if (room && tenantsOf(room).some((t) => t.uid === uid)) {
      $("#billRoom").value = room.id;
      renderUserSelect();
      $("#billUser").value = uid;
    }
  }
  renderBreakdown(b);
  $("#billTotal").textContent = peso(b.total);
  hint.textContent = b.t.sent
    ? "This saved bill was already sent."
    : "Filled in from Meter Bill Setup. Draft a message if you like, then send.";
  hint.hidden = false;
}
$("#billRoom").addEventListener("change", () => { renderUserSelect(); autofillBill(true); });
$("#billUser").addEventListener("change", () => autofillBill(true));

function resetBillForm() {
  $("#billForm").reset();
  renderBillRooms();
  renderUserSelect();
  autofillBill(true);
}

async function sendToAll() {
  const list = readyTemplates();
  if (!list.length) return toast("Nothing is ready to send. Save the tenants' bills in Meter Bill Setup first.", "error");
  if (list.some((t) => !t.dueDate)) return toast("Some saved bills have no due date. Set it in Meter Bill Setup first.", "error");
  const sum = list.reduce((n, t) => n + (Number(t.total) || 0), 0);
  const ok = await confirmDialog({
    title: `Send ${list.length} bill${list.length === 1 ? "" : "s"} to all?`,
    text: `Each tenant gets their own bill and a notification. Combined total: ${peso(sum)}.`,
    okLabel: "Send to all",
  });
  if (!ok) return;
  await run($("#billSubmit"), async () => {
    const CHUNK = 100;
    for (let i = 0; i < list.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const t of list.slice(i, i + CHUNK)) {
        const person = state.users.find((u) => uidOf(u) === t.userId);
        const total = Math.round((Number(t.total) || 0) * 100) / 100;
        const items = billItems(t);
        const rawName = String(t.userName || (person ? displayName(person) : ""));
        const message = allMessage(firstNameOf(rawName), items, total, fmtDay(t.dueDate));
        const billRef = doc(collection(db, "bills"));
        batch.set(billRef, {
          userId: t.userId,
          userName: rawName,
          userEmail: person?.email || "",
          roomName: t.roomName || "",
          ...items, total,
          dueDate: t.dueDate,
          note: t.note || "",
          message,
          status: "unpaid",
          createdAt: serverTimestamp(),
          sentBy: adminEmail,
        });
        queueNotification(batch, t.userId, "New bill", message, "bill", { billId: billRef.id });
        batch.update(doc(db, "billTemplates", t.id), { sent: true, sentAt: serverTimestamp(), sentBillId: billRef.id });
      }
      await batch.commit();
    }
    toast(`Sent ${list.length} bill${list.length === 1 ? "" : "s"}.`, "success");
    resetBillForm();
  });
}

$("#billForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = $("#billUser").value;
  if (uid === ALL) return sendToAll();
  const tenant = state.users.find((u) => uidOf(u) === uid);
  if (!tenant) return toast("Please select a tenant.", "error");
  const b = currentBill();
  if (!b) return toast("No saved bill for this tenant. Set it up in Meter Bill Setup first.", "error");
  if (!(b.total > 0)) return toast("This saved bill has no amount.", "error");
  if (!b.dueDate) return toast("This saved bill has no due date. Set it in Meter Bill Setup first.", "error");
  if (b.t.sent) {
    const again = await confirmDialog({
      title: "Send again?",
      text: `${displayName(tenant)}'s saved bill was already sent. Send another bill for it?`,
      okLabel: "Send again",
    });
    if (!again) return;
  }

  await run($("#billSubmit"), async () => {
    const customMessage = $("#billMessage").value.trim();
    const batch = writeBatch(db);
    const billRef = doc(collection(db, "bills"));
    batch.set(billRef, {
      userId: uid,
      userName: displayName(tenant),
      userEmail: tenant.email || "",
      roomName: b.roomName,
      ...b.items, total: b.total,
      dueDate: b.dueDate,
      note: b.note,
      message: customMessage,
      status: "unpaid",
      createdAt: serverTimestamp(),
      sentBy: adminEmail,
    });
    queueNotification(
      batch, uid, "New bill",
      customMessage || `Your bill of ${peso(b.total)} is due on ${fmtDay(b.dueDate)}.`,
      "bill", { billId: billRef.id }
    );
    batch.update(doc(db, "billTemplates", b.t.id), { sent: true, sentAt: serverTimestamp(), sentBillId: billRef.id });
    await batch.commit();
    toast(`Bill sent to ${displayName(tenant)}.`, "success");
    resetBillForm();
  });
});

$("#billDraft").addEventListener("click", (e) => {
  const tenant = state.users.find((u) => uidOf(u) === $("#billUser").value);
  if (!tenant) return toast("Select a tenant first.", "error");
  const b = currentBill();
  if (!b) return toast("No saved bill for this tenant. Set it up in Meter Bill Setup first.", "error");
  if (!b.dueDate) return toast("This saved bill has no due date. Set it in Meter Bill Setup first.", "error");

  withDrafting(e.currentTarget, async () => {
    $("#billMessage").value = await draftBillMessage({
      firstName: firstNameOf(displayName(tenant)),
      roomName: b.roomName,
      items: b.items,
      total: b.total,
      dueDate: fmtDay(b.dueDate),
      note: b.note,
      language: $("#billLang").value,
    });
    toast("Draft ready. Review and edit it before sending.", "success");
  });
});

function owingItem(o) {
  return `
    <div class="req-item bill-item">
      <div class="avatar-initial">${esc(initials(o.name))}</div>
      <div class="req-main">
        <div class="req-title">
          <strong>${esc(o.name)}</strong>
          <span class="badge ${o.overdue ? "overdue" : "unpaid"}">${o.overdue ? "Overdue" : "Unpaid"}</span>
        </div>
        <span class="owing-meta">${esc([o.room, o.due ? `Due ${fmtDay(o.due)}` : ""].filter(Boolean).join(" · "))}</span>
      </div>
      <div class="req-actions"><span class="bill-amount">${esc(peso(o.amount))}</span></div>
    </div>`;
}

function renderBills() {
  const list = [...state.bills];
  const s = billStats(list);
  $("#owingCount").textContent = s.owing.length;
  $("#owingList").innerHTML = s.owing.length
    ? s.owing.map(owingItem).join("")
    : emptyRow(list.length ? "Everyone is paid up" : "No bills sent yet", list.length ? "No tenant has an unpaid bill." : "Once you send bills, who has not paid will show up here.", ICON.card);
  updateBillSummary(list);
}

const billSummaryEl = $("#billSummary");

const BILL_SUMMARY_CACHE = "billSummaryCache";
let billSummarySig = "";
let billSummaryToken = 0;
let billSummaryWarned = false;

const readSummaryCache = (sig) => {
  try {
    const c = JSON.parse(localStorage.getItem(BILL_SUMMARY_CACHE) || "null");
    return c && c.sig === sig ? String(c.text || "") : "";
  } catch {
    return "";
  }
};
const writeSummaryCache = (sig, text) => {
  try {
    localStorage.setItem(BILL_SUMMARY_CACHE, JSON.stringify({ sig, text }));
  } catch {
    return;
  }
};

function billStats(list) {
  const today = todayIso();
  const s = { count: list.length, total: 0, paidCount: 0, paidTotal: 0, unpaidCount: 0, unpaidTotal: 0, overdueCount: 0, owing: [] };
  const owing = new Map();
  for (const b of list) {
    const amount = Number(b.total) || 0;
    s.total += amount;
    if (b.status === "paid") {
      s.paidCount++;
      s.paidTotal += amount;
      continue;
    }
    const overdue = !!b.dueDate && b.dueDate < today;
    s.unpaidCount++;
    s.unpaidTotal += amount;
    if (overdue) s.overdueCount++;
    const name = b.userName || b.userEmail || "Unknown user";
    const key = b.userId || name;
    const row = owing.get(key) || { name, amount: 0, overdue: false, room: b.roomName || "", due: "" };
    row.amount += amount;
    row.overdue = row.overdue || overdue;
    if (b.dueDate && (!row.due || b.dueDate < row.due)) row.due = b.dueDate;
    owing.set(key, row);
  }
  s.owing = [...owing.values()].sort((a, b) => Number(b.overdue) - Number(a.overdue) || b.amount - a.amount);
  return s;
}

function plainSummary(s) {
  if (!s.unpaidCount) return s.count === 1 ? "The bill you sent has been paid." : "All the bills you sent have been paid.";
  return `${s.paidCount} of ${s.count} bill${s.count === 1 ? "" : "s"} paid. ${s.unpaidCount} still unpaid${s.overdueCount ? `, ${s.overdueCount} of them overdue` : ""}.`;
}

function paintBillSummary(s, text, waiting = false) {
  const facts = [
    `${s.count} sent`,
    `${peso(s.total)} billed`,
    `${s.paidCount} paid`,
    `${s.unpaidCount} unpaid (${peso(s.unpaidTotal)})`,
  ];
  if (s.overdueCount) facts.push(`${s.overdueCount} overdue`);
  billSummaryEl.innerHTML = `<div class="ai-report">${ICON.spark}<div><span class="ai-report-label">AI Summary</span><p${waiting ? ' class="ai-wait"' : ""}>${esc(text)}</p><span class="bs-stats">${esc(facts.join(" · "))}</span></div></div>`;
  billSummaryEl.hidden = false;
}

async function updateBillSummary(list) {
  if (!list.length) {
    billSummarySig = "";
    billSummaryToken++;
    billSummaryEl.hidden = true;
    return;
  }
  const s = billStats(list);
  const sig = JSON.stringify([s.count, s.paidCount, s.unpaidCount, s.overdueCount, Math.round(s.total * 100), s.owing.map((o) => [o.name, o.overdue])]);
  if (sig === billSummarySig) return;
  billSummarySig = sig;
  const token = ++billSummaryToken;

  const cached = readSummaryCache(sig);
  if (cached) return paintBillSummary(s, cached);

  paintBillSummary(s, "Summarizing with AI…", true);
  let text = "";
  try {
    text = await summarizeBills(s);
  } catch (err) {
    console.error(err);
    if (!billSummaryWarned) {
      billSummaryWarned = true;
      toast(explainAiError(err), "error");
    }
  }
  if (token !== billSummaryToken) return;
  if (text) writeSummaryCache(sig, text);
  paintBillSummary(s, text || plainSummary(s));
}

const tsDate = (ts) => (ts && typeof ts.toDate === "function" ? ts.toDate() : null);
const glStamp = (ts) => {
  const d = tsDate(ts);
  return d ? d.toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "-";
};
const glTime = (ts) => {
  const d = tsDate(ts);
  return d ? d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : "-";
};
const glDay = (ts) => {
  const d = tsDate(ts);
  return d ? d.toLocaleDateString("en-PH", { dateStyle: "medium" }) : "-";
};
const glSecs = (ts) => tsDate(ts)?.getTime() || 0;
const stayLabel = (from, to) => {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
};
const glName = (u) =>
  u.name || u.fullName || u.fullname ||
  [u.firstName, u.middleName, u.lastName].map((p) => String(p || "").trim()).filter(Boolean).join(" ") ||
  displayName(u);
const ageOf = (u) => {
  if (!u.birthDate) return u.age ?? "";
  const b = new Date(u.birthDate + "T00:00:00");
  if (Number.isNaN(b.getTime())) return "";
  const t = new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
};
const GL_MAX_ROWS = 300;
const GL_HEAD = (first) =>
  `<div class="gl-row gl-headrow" aria-hidden="true"><span>${first}</span><span>Time in</span><span>Time out</span><span>Stayed</span><span>Status</span></div>`;

function renderGateTenant() {
  if (!gl.uid) return;
  const u = state.users.find((x) => x.id === gl.uid);
  const name = u ? glName(u) : "Unknown tenant";
  const mine = state.logs.filter((l) => l.userId === gl.uid).sort((a, b) => glSecs(b.timeIn) - glSecs(a.timeIn));
  const inside = mine.length > 0 && !mine[0].timeOut;
  const done = mine.filter((l) => tsDate(l.timeOut) && tsDate(l.timeIn));
  const avg = done.length ? done.reduce((sum, l) => sum + (tsDate(l.timeOut) - tsDate(l.timeIn)), 0) / done.length : 0;
  const lastOut = mine.filter((l) => l.timeOut).sort((a, b) => glSecs(b.timeOut) - glSecs(a.timeOut))[0];

  $("#tmHead").innerHTML = `<span class="gl-avatar tm-avatar" aria-hidden="true">${esc(initials(name))}</span>
    <div class="tm-id"><div class="tm-name">${esc(name)}</div>
    <div class="gl-sub">Age ${esc(u ? ageOf(u) || "-" : "-")} &bull; ${esc(u?.mobile || "No contact number")}</div></div>
    <span class="badge ${inside ? "available" : ""}">${inside ? "Inside now" : "Out"}</span>`;

  const stats = [
    ["Status", inside ? "Inside" : "Out"],
    ["Total visits", mine.length],
    ["Last time in", mine[0] ? glStamp(mine[0].timeIn) : "-"],
    ["Last time out", lastOut ? glStamp(lastOut.timeOut) : "-"],
    ["Average stay", done.length ? stayLabel(0, avg) : "-"],
  ];
  $("#tmStats").innerHTML = stats.map(([label, value]) => `<div class="tm-stat"><span>${label}</span><strong>${esc(value)}</strong></div>`).join("");

  $("#tmList").innerHTML = mine.length
    ? GL_HEAD("Date") +
      mine.slice(0, GL_MAX_ROWS).map((l) => {
        const tin = tsDate(l.timeIn);
        const tout = tsDate(l.timeOut);
        const out = !!l.timeOut;
        const outText = !out ? "Still inside" : tin && tout && tin.toDateString() === tout.toDateString() ? glTime(l.timeOut) : `${glDay(l.timeOut)}, ${glTime(l.timeOut)}`;
        return `<div class="gl-row">
          <div class="gl-cell gl-date" data-label="Date">${esc(glDay(l.timeIn))}</div>
          <div class="gl-cell" data-label="Time in">${esc(glTime(l.timeIn))}</div>
          <div class="gl-cell" data-label="Time out">${esc(outText)}</div>
          <div class="gl-cell" data-label="Stayed">${out && tin && tout ? stayLabel(tin, tout) : "-"}</div>
          <span class="badge ${out ? "" : "available"}">${out ? "Out" : "Inside"}</span>
        </div>`;
      }).join("")
    : emptyRow("No time in or out records for this tenant", "");
}

function openGateTenant(uid) {
  gl.uid = uid;
  $("#glMain").hidden = true;
  $("#glDetail").hidden = false;
  $("#pageTitle").textContent = "Time Monitoring";
  renderGateTenant();
  window.scrollTo({ top: 0 });
}

function closeGateTenant() {
  resetGatePane();
  $("#pageTitle").textContent = "Gate Logs";
  renderGateLog();
}

function renderGateLog() {
  renderGateTenant();
  const people = new Map(state.users.map((u) => [u.id, u]));
  const nameFor = (uid) => (people.has(uid) ? glName(people.get(uid)) : "Unknown tenant");
  const logs = [...state.logs].sort((a, b) => glSecs(b.timeIn) - glSecs(a.timeIn));
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const isToday = (l) => {
    const d = tsDate(l.timeIn);
    return !!d && d >= midnight;
  };
  const inside = logs.filter((l) => !l.timeOut).length;
  const today = logs.filter(isToday).length;

  $("#glInside").textContent = `${inside} inside now`;
  $("#glToday").textContent = `${today} timed in today`;
  const badge = $("#countInside");
  badge.textContent = inside;
  badge.hidden = !inside;

  const q = gl.q.trim().toLowerCase();
  const rows = logs.filter((l) => {
    if (gl.filter === "inside" && l.timeOut) return false;
    if (gl.filter === "out" && !l.timeOut) return false;
    if (gl.filter === "today" && !isToday(l)) return false;
    return !q || nameFor(l.userId).toLowerCase().includes(q);
  });

  if (!rows.length) {
    $("#glList").innerHTML = emptyRow(
      logs.length ? "No matching records" : "No gate activity yet",
      logs.length ? "" : "Time in and out records will show up here after tenants scan the gate QR."
    );
    return;
  }

  $("#glList").innerHTML =
    GL_HEAD("Tenant") +
    rows.slice(0, GL_MAX_ROWS).map((l) => {
      const u = people.get(l.userId);
      const name = nameFor(l.userId);
      const out = !!l.timeOut;
      const tin = tsDate(l.timeIn);
      const tout = tsDate(l.timeOut);
      const stay = out && tin && tout ? stayLabel(tin, tout) : "-";
      return `<div class="gl-row" data-uid="${esc(l.userId)}" role="button" tabindex="0" title="Open time monitoring">
        <div class="gl-who"><span class="gl-avatar" aria-hidden="true">${esc(initials(name))}</span>
          <div class="gl-id"><div class="gl-name">${esc(name)}</div><div class="gl-sub">${esc(u?.mobile || "No contact number")}</div></div></div>
        <div class="gl-cell" data-label="Time in">${esc(glStamp(l.timeIn))}</div>
        <div class="gl-cell" data-label="Time out">${out ? esc(glStamp(l.timeOut)) : "Still inside"}</div>
        <div class="gl-cell" data-label="Stayed">${stay}</div>
        <span class="badge ${out ? "" : "available"}">${out ? "Out" : "Inside"}</span>
      </div>`;
    }).join("");
}

$("#glFilter").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  gl.filter = chip.dataset.filter;
  $$(".chip", $("#glFilter")).forEach((c) => c.classList.toggle("active", c === chip));
  renderGateLog();
});
$("#glSearch").addEventListener("input", (e) => {
  gl.q = e.target.value;
  renderGateLog();
});
$("#glList").addEventListener("click", (e) => {
  const row = e.target.closest("[data-uid]");
  if (row) openGateTenant(row.dataset.uid);
});
$("#glList").addEventListener("keydown", (e) => {
  const row = e.target.closest("[data-uid]");
  if (row && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openGateTenant(row.dataset.uid);
  }
});
$("#glBack").addEventListener("click", closeGateTenant);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && gl.uid && !$$(".modal:not([hidden])").length) closeGateTenant();
});

const fmtTime = (hhmm) => {
  const [h, m] = String(hhmm || "").split(":").map(Number);
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return "";
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
};

function renderProofBadge() {
  const badge = $("#countProofs");
  if (!badge) return;
  const n = state.proofs.filter(isPending).length;
  badge.textContent = n;
  badge.hidden = !n;
}

const photoOf = (u) => (typeof u?.photo === "string" && u.photo.startsWith("data:image/") ? u.photo : "");
const adminPhoto = (email) => {
  const sender = state.users.find((u) => u.role === "admin" && email && u.email === email);
  return photoOf(sender) || photoOf(state.users.find((u) => u.id === adminUid)) || DEFAULT_AVATAR;
};
const sentByFields = () => {
  const photo = photoOf(state.users.find((u) => u.id === adminUid));
  return { sentBy: adminEmail, ...(photo && photo.length < 150000 ? { sentByPhoto: photo } : {}) };
};
const adminAvatar = (email) => `<img class="avatar-initial" src="${esc(adminPhoto(email))}" alt="Admin" />`;

function annItem(a) {
  const details = [];
  if (a.date) {
    const formatted = fmtDay(a.date);
    if (formatted && formatted !== a.date) details.push(`Date: ${formatted}`);
  }
  if (a.time) {
    const formatted = fmtTime(a.time);
    if (formatted) details.push(`Time: ${formatted}`);
  }
  if (a.place && a.place.trim()) details.push(`Place: ${esc(a.place)}`);
  const detailsHtml = details.length ? `<p class="ann-details">${details.join("<br>")}</p>` : "";

  return `
    <div class="req-item">
      ${adminAvatar(a.sentBy)}
      <div class="req-main">
        <div class="req-title"><strong>${esc(a.title)}</strong></div>
        ${detailsHtml}
        <p class="ann-body">${esc(a.message)}</p>
        <span class="req-meta">Posted ${esc(fmtDate(a.createdAt))}</span>
      </div>
    </div>`;
}

function renderAnnouncements() {
  const list = [...state.announcements].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  $("#annCount").textContent = list.length;
  $("#annList").innerHTML = list.length
    ? list.map(annItem).join("")
    : emptyRow("No announcements yet", "Announcements you post will be listed here.");
}

const draftSources = new Map();
const sourceTopic = (input) => {
  const typed = input.value.trim();
  const last = draftSources.get(input.id);
  return last && last.title === typed ? last.topic : typed;
};
function applyDraftTitle(input, topic, title) {
  if (!title) return;
  input.value = title;
  draftSources.set(input.id, { topic, title });
}
["#annForm", "#noticeForm"].forEach((sel) => $(sel).addEventListener("reset", () => draftSources.clear()));

$("#annDraft").addEventListener("click", (e) => {
  const topic = sourceTopic($("#annTopic"));
  if (!topic) return toast("Enter the topic first.", "error");
  const date = $("#annDate").value;

  withDrafting(e.currentTarget, async () => {
    const draft = await draftAnnouncement({
      topic,
      dateText: date ? fmtDay(date) : "",
      timeText: fmtTime($("#annTime").value),
      place: $("#annPlace").value.trim(),
      language: $("#annLang").value,
    });
    applyDraftTitle($("#annTopic"), topic, draft.title);
    $("#annMessage").value = draft.message;
    toast("Draft ready. Review and edit it before posting.", "success");
  });
});

$("#annForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const topic = $("#annTopic").value.trim();
  const message = $("#annMessage").value.trim();
  if (!topic || !message) return toast("Add a topic and a message first.", "error");
  const ok = await confirmDialog({
    title: "Post announcement?",
    text: "Every tenant will be able to read it on their Announcements page.",
    okLabel: "Post",
  });
  if (!ok) return;
  await run($("#annSubmit"), async () => {
    const annData = { title: topic, message, createdAt: serverTimestamp(), ...sentByFields() };
    const date = $("#annDate").value;
    const time = $("#annTime").value;
    const place = $("#annPlace").value.trim();
    if (date) annData.date = date;
    if (time) annData.time = time;
    if (place) annData.place = place;
    await addDoc(collection(db, "announcements"), annData);
    $("#annForm").reset();
    toast("Announcement posted.", "success");
  });
});

const daysBetween = (from, to) => Math.max(0, Math.round((new Date(`${to}T00:00:00`) - new Date(`${from}T00:00:00`)) / 86400000));
function noticeText(plan, row, today) {
  const L = plan.labels;
  const first = firstNameOf(row.name);
  const lines = [first ? `${L.hello} ${first},` : `${L.hello},`, "", plan.intro, ""];
  const facts = [];
  if (plan.kind === "overdue" || plan.kind === "upcoming") {
    if (row.amount > 0) facts.push(`${L.amount}: ${peso(row.amount)}`);
    const due = plan.kind === "upcoming" ? plan.date || row.due : row.due || plan.date;
    if (due) facts.push(`${L.due}: ${fmtDay(due)}`);
    if (plan.kind === "overdue" && row.due) facts.push(L.days(daysBetween(row.due, today)));
  } else if (plan.date) {
    facts.push(`${L.date}: ${fmtDay(plan.date)}`);
  }
  if (facts.length) lines.push(...facts, "");
  lines.push(plan.closing);
  return lines.join("\n").slice(0, 500);
}

const nameParts = (name, u) => {
  const clean = (v) => String(v || "").trim();
  let first = clean(u?.firstName);
  let middle = clean(u?.middleName);
  let last = clean(u?.lastName);
  if (!first || !last) {
    const words = clean(name).split(/\s+/).filter(Boolean);
    if (words.length === 1) return { first: words[0], middle: "", last: "" };
    last = words.pop();
    middle = words.length > 1 ? words.pop() : "";
    first = words.join(" ");
  }
  return { first, middle, last };
};
const lastFirstLabel = (p) => [p.last, p.middle, p.first].filter(Boolean).join(", ");
const byText = (a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: "base" });

function renderNoticeRecipients() {
  const sel = $("#noticeRecipient");
  const prev = sel.value;
  const people = new Map();

  state.users.forEach((u) => {
    if (u.role !== "admin") people.set(uidOf(u), { uid: uidOf(u), parts: nameParts(glName(u), u) });
  });
  state.rooms.forEach((r) =>
    tenantsOf(r).forEach((t) => {
      if (t.uid && !people.has(t.uid)) people.set(t.uid, { uid: t.uid, parts: nameParts(t.name, null) });
    })
  );

  const list = [...people.values()].sort(
    (a, b) => byText(a.parts.last, b.parts.last) || byText(a.parts.first, b.parts.first) || byText(a.parts.middle, b.parts.middle)
  );

  sel.innerHTML =
    `<option value="">Select a tenant…</option>` +
    list.map((p) => `<option value="${esc(p.uid)}">${esc(lastFirstLabel(p.parts))}</option>`).join("");
  if (prev && [...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

const NOTICE_LABELS = {
  English: { hello: "Hi", amount: "Amount due", due: "Due date", days: (n) => `Days overdue: ${n}`, date: "Date" },
  Tagalog: { hello: "Kumusta", amount: "Halagang dapat bayaran", due: "Takdang petsa", days: (n) => `Araw na lampas: ${n}`, date: "Petsa" },
};

$("#noticeDraft").addEventListener("click", (e) => {
  const uid = $("#noticeRecipient").value;
  const topic = sourceTopic($("#noticeTopic"));
  if (!uid) return toast("Select a tenant first.", "error");
  if (!topic) return toast("Enter a topic first.", "error");
  const tenant = state.users.find((u) => uidOf(u) === uid);

  withDrafting(e.currentTarget, async () => {
    const today = todayIso();
    const plan = await interpretNotice({ prompt: topic, rooms: state.rooms.map((r) => r.name), today, language: $("#noticeLang").value });
    plan.labels = NOTICE_LABELS[$("#noticeLang").value] ?? NOTICE_LABELS.English;
    const owed = state.bills.filter((b) => b.userId === uid && b.status !== "paid");
    const row = {
      uid,
      name: tenant ? displayName(tenant) : "",
      amount: owed.reduce((n, b) => n + (Number(b.total) || 0), 0),
      due: owed.map((b) => b.dueDate).filter(Boolean).sort()[0] || "",
      overdue: owed.some((b) => b.dueDate && b.dueDate < today),
    };
    applyDraftTitle($("#noticeTopic"), topic, plan.title);
    $("#noticePrompt").value = noticeText(plan, row, today);
    toast("Draft ready. Review and edit it before sending.", "success");
  });
});

$("#noticeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = $("#noticeRecipient").value;
  const topic = $("#noticeTopic").value.trim();
  const message = $("#noticePrompt").value.trim();
  if (!uid) return toast("Select a tenant to send to.", "error");
  if (!topic) return toast("Add a topic.", "error");
  if (!message) return toast("Write a message.", "error");
  const tenant = state.users.find((u) => uidOf(u) === uid);
  if (!tenant) return toast("Tenant not found.", "error");
  await run($("#noticeSubmit"), async () => {
    const batch = writeBatch(db);
    queueNotification(batch, uid, topic, message, "notice", { noticeKind: "custom" });
    await batch.commit();
    await addDoc(collection(db, "noticeLogs"), {
      prompt: message,
      kind: "custom",
      audience: "tenants",
      title: topic,
      count: 1,
      recipients: [displayName(tenant)],
      createdAt: serverTimestamp(),
      ...sentByFields(),
    });
    const box = $("#noticeResult");
    box.className = "notice-result ok";
    box.innerHTML = `<strong>Sent to ${esc(displayName(tenant))}</strong>${esc(message.slice(0, 120))}${message.length > 120 ? "…" : ""}`;
    box.hidden = false;
    draftSources.delete("noticeTopic");
    $("#noticeTopic").value = "";
    $("#noticePrompt").value = "";
    $("#noticeRecipient").value = "";
    toast(`Notice sent to ${displayName(tenant)}.`, "success");
  });
});

function renderNoticeLogs() {
  const list = [...state.noticeLogs].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  $("#noticeCount").textContent = list.length;
  $("#noticeList").innerHTML = list.length
    ? list.slice(0, 30).map((n) => `
        <div class="req-item">
          ${adminAvatar(n.sentBy)}
          <div class="req-main">
            <div class="req-title"><strong>${esc(n.title || "Notice")}</strong></div>
            <span class="req-sub">Sent to ${esc(n.count)} tenant${Number(n.count) === 1 ? "" : "s"} · ${esc(fmtDate(n.createdAt))}</span>
            <p class="req-desc">${esc((n.recipients || []).join(", "))}</p>
            <span class="req-meta">"${esc(n.prompt)}"</span>
          </div>
        </div>`).join("")
    : emptyRow("No private notices yet", "Notices you send will be listed here.");
}

const actions = {
  "set-status": (b) => setStatus(b.dataset.id, b.dataset.status),
  "remove-room": (b) => removeRoom(b.dataset.id),
  "remove-tenant": (b) => removeTenant(b.dataset.id, b.dataset.key),
  "assign-reserve": () => addTenant(tenantRoomId, true),
  "assign-occupy": () => addTenant(tenantRoomId, false),
  "confirm-reservation": (b) => decideReservation(b.dataset.id, "confirmed"),
  "reject-reservation": (b) => decideReservation(b.dataset.id, "rejected"),
  "confirm-repair": (b) => decideRepair(b.dataset.id, "confirmed"),
  "reject-repair": (b) => decideRepair(b.dataset.id, "rejected"),
};
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || !actions[btn.dataset.action]) return;
  run(btn, () => actions[btn.dataset.action](btn));
});

const annAudience = $("#annAudience");
function switchAnnAudience(val) {
  $$(".ann-pane").forEach((p) => { p.hidden = p.dataset.pane !== val; });
  $$(".ann-list-panel").forEach((p) => { p.hidden = p.dataset.list !== val; });
}
annAudience.addEventListener("change", () => switchAnnAudience(annAudience.value));
switchAnnAudience(annAudience.value);

function startApp(user) {
  adminEmail = user.email || "";
  $("#sidebarEmail").textContent = adminEmail || "Signed in";
  adminUid = user.uid;

  renderRooms(); renderStats(); renderReservations(); renderRepairs();
  renderBillRooms(); renderUserSelect(); renderNoticeRecipients(); renderBills(); renderProofBadge(); renderAnnouncements(); renderNoticeLogs(); autofillBill();

  listen("rooms", "rooms", () => { renderRooms(); renderStats(); renderReservations(); renderTenantModal(); renderUserSelect(); renderNoticeRecipients(); });
  listen("reservations", "reservations", () => { renderReservations(); renderTenantModal(); });
  listen("repairRequests", "repairs", () => {
    queueTriage();
    renderRepairs();
  });
  listen("users", "users", () => { profileImg.src = adminPhoto(adminEmail); renderAnnouncements(); renderNoticeLogs(); renderUserSelect(); renderNoticeRecipients(); renderTenantModal(); renderGateLog(); });
  listen("timelogs", "logs", renderGateLog);
  listen("bills", "bills", renderBills);
  listen("paymentProofs", "proofs", renderProofBadge);
  listen("announcements", "announcements", renderAnnouncements);
  listen("billTemplates", "templates", () => { autofillBill(); });
  listen("noticeLogs", "noticeLogs", renderNoticeLogs);
}

onAuthStateChanged(auth, async (user) => {
  if (!user) {
    return showGate({ title: "Please sign in", text: "You need to sign in with an admin account to open this page." });
  }
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!(snap.exists() && snap.data().role === "admin")) {
      return showGate({
        title: "Admins only",
        text: `${user.email || "This account"} is not an admin. To make it one, open Firestore → users → ${user.uid} and set role to "admin".`,
        login: false,
        signOutBtn: true,
      });
    }
  } catch (err) {
    console.error(err);
    return showGate({
      title: "Couldn't verify access",
      text: err.code === "permission-denied" ? "Permission denied while reading your account. Check your Firestore rules." : err.message,
      signOutBtn: true,
    });
  }
  hideGate();
  if (!started) {
    started = true;
    startApp(user);
  }
});