import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, updateDoc, onSnapshot, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const DP_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DP_DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const DP_ISO = /^\d{4}-\d{2}-\d{2}$/;
const DP_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/></svg>';

const dpNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
const dpPad = (n) => String(n).padStart(2, "0");
const dpIso = (y, m, d) => `${y}-${dpPad(m + 1)}-${dpPad(d)}`;
const dpLabel = (v) => {
  if (!DP_ISO.test(v)) return "";
  const [y, m, d] = v.split("-").map(Number);
  return `${DP_MONTHS[m - 1]} ${d}, ${y}`;
};

let dpCurrent = null;

function createDatePicker(input, { placeholder = "Select a date" } = {}) {
  if (!input || input.dataset.dp) return;
  input.dataset.dp = "1";

  const read = () => dpNative.get.call(input);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "date-btn";
  btn.id = `${input.id || "date"}Btn`;
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<span class="dp-text"></span>${DP_ICON}`;
  const text = btn.querySelector(".dp-text");

  const wrap = document.createElement("div");
  wrap.className = "dp";
  wrap.append(btn);

  const pop = document.createElement("div");
  pop.className = "calendar";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Choose a date");
  document.body.append(pop);

  const sync = () => {
    const t = dpLabel(read());
    text.textContent = t || placeholder;
    btn.classList.toggle("filled", !!t);
  };

  Object.defineProperty(input, "value", {
    configurable: true,
    get() { return dpNative.get.call(this); },
    set(v) { dpNative.set.call(this, v); sync(); },
  });

  input.type = "hidden";
  input.after(wrap);
  document.querySelector(`label[for="${input.id}"]`)?.setAttribute("for", btn.id);
  input.form?.addEventListener("reset", () => {
    dpNative.set.call(input, "");
    sync();
  });
  sync();

  let view = { y: 0, m: 0 };

  const place = () => {
    const r = btn.getBoundingClientRect();
    const h = pop.offsetHeight || 340;
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= h + 12 || r.top < h + 12 ? r.bottom + 6 : r.top - h - 6;
    pop.style.top = `${Math.max(8, top)}px`;
    pop.style.left = `${Math.min(Math.max(8, r.left), Math.max(8, window.innerWidth - pop.offsetWidth - 8))}px`;
  };

  const render = () => {
    const now = new Date();
    const todayIso = dpIso(now.getFullYear(), now.getMonth(), now.getDate());
    const value = read();
    const { y, m } = view;
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const from = Math.min(now.getFullYear() - 1, y);
    const to = Math.max(now.getFullYear() + 5, y);
    const years = [];
    for (let i = from; i <= to; i++) years.push(i);

    let cells = DP_DOW.map((d) => `<span class="cal-dow">${d}</span>`).join("") + "<span></span>".repeat(first);
    for (let d = 1; d <= days; d++) {
      const v = dpIso(y, m, d);
      cells += `<button class="cal-day${v === value ? " sel" : ""}${v === todayIso ? " today" : ""}" data-day="${d}" type="button">${d}</button>`;
    }

    pop.innerHTML = `<div class="cal-head">
      <button class="cal-nav" data-nav="-1" type="button" aria-label="Previous month">&lsaquo;</button>
      <select class="cal-month" aria-label="Month">${DP_MONTHS.map((n, i) => `<option value="${i}"${i === m ? " selected" : ""}>${n}</option>`).join("")}</select>
      <select class="cal-year" aria-label="Year">${years.map((n) => `<option${n === y ? " selected" : ""}>${n}</option>`).join("")}</select>
      <button class="cal-nav" data-nav="1" type="button" aria-label="Next month">&rsaquo;</button>
    </div>
    <div class="cal-grid">${cells}</div>
    <div class="cal-foot"><button class="cal-link" type="button" data-today>Today</button><button class="cal-link" type="button" data-clear>Clear</button></div>`;
  };

  const api = {
    close() {
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (dpCurrent === api) dpCurrent = null;
    },
  };

  const open = () => {
    if (dpCurrent && dpCurrent !== api) dpCurrent.close();
    const v = read();
    const now = new Date();
    if (DP_ISO.test(v)) {
      const [y, m] = v.split("-").map(Number);
      view = { y, m: m - 1 };
    } else {
      view = { y: now.getFullYear(), m: now.getMonth() };
    }
    render();
    pop.hidden = false;
    place();
    btn.setAttribute("aria-expanded", "true");
    dpCurrent = api;
  };

  const commit = (value) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    api.close();
    btn.focus();
  };

  btn.addEventListener("click", () => (pop.hidden ? open() : api.close()));

  pop.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    const day = e.target.closest("[data-day]");
    if (nav) {
      view.m += Number(nav.dataset.nav);
      if (view.m < 0) { view.m = 11; view.y--; }
      if (view.m > 11) { view.m = 0; view.y++; }
      render();
      place();
    } else if (day) {
      commit(dpIso(view.y, view.m, Number(day.dataset.day)));
    } else if (e.target.closest("[data-today]")) {
      const now = new Date();
      commit(dpIso(now.getFullYear(), now.getMonth(), now.getDate()));
    } else if (e.target.closest("[data-clear]")) {
      commit("");
    }
  });

  pop.addEventListener("change", (e) => {
    if (e.target.classList.contains("cal-month")) view.m = Number(e.target.value);
    if (e.target.classList.contains("cal-year")) view.y = Number(e.target.value);
    render();
    place();
  });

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

const MP_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MP_ISO = /^\d{4}-\d{2}$/;
let mpCurrent = null;

function createMonthPicker(input) {
  if (!input || input.dataset.mp) return;
  input.dataset.mp = "1";

  const mpNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  const read = () => mpNative.get.call(input);

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mp-btn";
  btn.setAttribute("aria-haspopup", "dialog");
  btn.setAttribute("aria-expanded", "false");
  btn.innerHTML = `<span class="mp-text"></span><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`;
  const text = btn.querySelector(".mp-text");

  const wrap = document.createElement("div");
  wrap.className = "mp";
  wrap.append(btn);

  const pop = document.createElement("div");
  pop.className = "mp-pop";
  pop.hidden = true;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Choose a month");
  document.body.append(pop);

  const fmtValue = (v) => {
    if (!MP_ISO.test(v)) return "";
    const [y, m] = v.split("-").map(Number);
    return `${DP_MONTHS[m - 1]} ${y}`;
  };

  const sync = () => {
    const v = read();
    const label = fmtValue(v);
    text.textContent = label || "Select a month";
    btn.classList.toggle("filled", !!label);
  };

  Object.defineProperty(input, "value", {
    configurable: true,
    get() { return mpNative.get.call(this); },
    set(v) { mpNative.set.call(this, v); sync(); },
  });

  input.after(wrap);
  document.querySelector(`label[for="${input.id}"]`)?.setAttribute("for", btn.id || input.id + "MpBtn");
  btn.id = input.id + "MpBtn";
  input.form?.addEventListener("reset", () => { mpNative.set.call(input, ""); sync(); });
  sync();

  let viewYear = new Date().getFullYear();

  const place = () => {
    const r = btn.getBoundingClientRect();
    const h = pop.offsetHeight || 230;
    const spaceBelow = window.innerHeight - r.bottom;
    const top = spaceBelow >= h + 12 || r.top < h + 12 ? r.bottom + 6 : r.top - h - 6;
    pop.style.top = `${Math.max(8, top)}px`;
    pop.style.left = `${Math.min(Math.max(8, r.left), window.innerWidth - pop.offsetWidth - 8)}px`;
  };

  const renderPop = () => {
    const now = new Date();
    const curVal = read();
    const [curY, curM] = MP_ISO.test(curVal) ? curVal.split("-").map(Number) : [0, 0];
    const grid = MP_MONTHS.map((name, i) => {
      const m = i + 1;
      const isToday = viewYear === now.getFullYear() && m === now.getMonth() + 1;
      const isSel = viewYear === curY && m === curM;
      return `<button class="mp-month-btn${isSel ? " sel" : isToday ? " today" : ""}" data-y="${viewYear}" data-m="${m}" type="button">${name}</button>`;
    }).join("");
    pop.innerHTML = `<div class="mp-head">
      <button class="mp-nav" data-nav="-1" type="button">&#8249;</button>
      <span class="mp-year">${viewYear}</span>
      <button class="mp-nav" data-nav="1" type="button">&#8250;</button>
    </div>
    <div class="mp-grid">${grid}</div>`;
  };

  const api = {
    close() {
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (mpCurrent === api) mpCurrent = null;
    },
  };

  const open = () => {
    if (mpCurrent && mpCurrent !== api) mpCurrent.close();
    const v = read();
    viewYear = MP_ISO.test(v) ? Number(v.split("-")[0]) : new Date().getFullYear();
    renderPop();
    pop.hidden = false;
    place();
    btn.setAttribute("aria-expanded", "true");
    mpCurrent = api;
  };

  const commit = (y, m) => {
    const val = `${y}-${String(m).padStart(2, "0")}`;
    mpNative.set.call(input, val);
    sync();
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    api.close();
    btn.focus();
  };

  btn.addEventListener("click", () => (pop.hidden ? open() : api.close()));

  pop.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    const mb = e.target.closest("[data-m]");
    if (nav) { viewYear += Number(nav.dataset.nav); renderPop(); place(); }
    else if (mb) commit(Number(mb.dataset.y), Number(mb.dataset.m));
  });

  document.addEventListener("click", (e) => {
    const path = e.composedPath();
    if (!pop.hidden && !path.includes(pop) && !path.includes(btn)) api.close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !pop.hidden) { api.close(); btn.focus(); }
  });
  window.addEventListener("resize", () => !pop.hidden && place());
  window.addEventListener("scroll", () => !pop.hidden && place(), true);
}

const LOGIN_PAGE = "login.html";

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
const isPending = (x) => !x.status || x.status === "pending";

const svg = (paths) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
const ICON = {
  inbox: svg('<path d="M3 13h5l1 3h6l1-3h5"/><path d="M5 5h14l2 8v6H3v-6z"/>'),
  card: svg('<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>'),
  spark: svg('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/>'),
};
const emptyRow = (title, text, icon = ICON.inbox) =>
  `<div class="empty-row"><div class="empty-icon">${icon}</div><h4>${esc(title)}</h4><p>${esc(text)}</p></div>`;
const statCard = (label, value) =>
  `<div class="stat-card"><div class="stat-label">${esc(label)}</div><div class="stat-value">${esc(value)}</div></div>`;

const DEFAULT_AVATAR =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eef0ff"/><circle cx="32" cy="25" r="11" fill="#818cf8"/><path d="M10 60c2-13 12-20 22-20s20 7 22 20z" fill="#818cf8"/></svg>`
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

const profileMenu = $("#profileMenu");
const profileBtn = $("#profileBtn");
function closeProfileMenu() {
  profileMenu.hidden = true;
  profileBtn.setAttribute("aria-expanded", "false");
}
profileBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  profileMenu.hidden = !profileMenu.hidden;
  profileBtn.setAttribute("aria-expanded", String(!profileMenu.hidden));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".profile-wrap")) closeProfileMenu();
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

const failedListeners = new Set();
function listen(name, onData) {
  onSnapshot(
    collection(db, name),
    (snap) => onData(snap.docs.map((d) => ({ ...d.data(), id: d.id }))),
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

let adminEmail = "";
let started = false;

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
    adminEmail = user.email || "";
    $("#adminEmail").textContent = adminEmail || "—";
    if (user.photoURL) profileImg.src = user.photoURL;
    startPage();
  }
});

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
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  $$(".modal:not([hidden])").forEach(closeModal);
  closeProfileMenu();
});

let rooms = [];
let settings = [];
let readings = [];
let templates = [];

const round2 = (n) => Math.round(n * 100) / 100;
const localMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (m) => {
  const [y, mo] = String(m).split("-").map(Number);
  return y && mo ? new Date(y, mo - 1, 1).toLocaleDateString("en-PH", { month: "long", year: "numeric" }) : String(m);
};
const floorName = (n) => ({ 1: "1st Floor", 2: "2nd Floor" }[n] || `Floor ${n}`);
const split = (amount, n) => {
  const cents = Math.round(amount * 100);
  const base = Math.floor(cents / n);
  const extra = cents - base * n;
  return Array.from({ length: n }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
};
const readNum = (id) => {
  const raw = $(`#${id}`).value;
  if (raw === "") return NaN;
  const v = Number(raw);
  return Number.isFinite(v) && v >= 0 ? v : NaN;
};

function tenantsOf(r) {
  if (Array.isArray(r.tenants) && r.tenants.length) {
    return r.tenants
      .filter((t) => t && (t.uid || t.name))
      .map((t) => ({ uid: t.uid || null, name: t.name || "Tenant" }));
  }
  if (r.reservedFor || r.reservedUserId) return [{ uid: r.reservedUserId || null, name: r.reservedFor || "Tenant" }];
  return [];
}
const billableTenants = (room) => tenantsOf(room).filter((t) => t.uid);

const ratesOf = () => {
  const s = settings.find((x) => x.id === "rates") || {};
  return { electric: Number(s.electricityRate) || 0, water: Number(s.waterRate) || 0 };
};
const roomsSorted = () =>
  [...rooms].sort((a, b) => (a.floor - b.floor) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
const lastReading = (roomId, beforeMonth) =>
  readings
    .filter((r) => r.roomId === roomId && (!beforeMonth || String(r.month) < beforeMonth))
    .sort((a, b) => String(b.month).localeCompare(String(a.month)) || toMs(b.createdAt) - toMs(a.createdAt))[0];

function renderRates() {
  const { electric, water } = ratesOf();
  const e = $("#rateElectric");
  const w = $("#rateWater");
  if (document.activeElement !== e) e.value = electric || "";
  if (document.activeElement !== w) w.value = water || "";
  renderCalc();
}

$("#rateForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const el = Number($("#rateElectric").value);
  const wa = Number($("#rateWater").value);
  if (!(el > 0) || !(wa > 0)) return toast("Enter both rates (greater than 0).", "error");
  await run($("#rateSubmit"), async () => {
    await setDoc(doc(db, "settings", "rates"), {
      electricityRate: round2(el), waterRate: round2(wa), updatedAt: serverTimestamp(), updatedBy: adminEmail,
    });
    toast("Rates saved.", "success");
  });
});

function renderReadingRooms() {
  const sel = $("#mrRoom");
  const prev = sel.value;
  const list = roomsSorted();
  sel.innerHTML =
    `<option value="">All rooms</option>` +
    list.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  if (prev && list.some((r) => r.id === prev)) sel.value = prev;
}

function calcReading() {
  const room = rooms.find((r) => r.id === $("#mrRoom").value);
  const allRooms = !$("#mrRoom").value;
  const { electric, water } = ratesOf();
  const ep = readNum("mrElecPrev"), ec = readNum("mrElecCurr"), wp = readNum("mrWaterPrev"), wc = readNum("mrWaterCurr");
  const ready = [ep, ec, wp, wc].every(Number.isFinite);
  const eu = ready ? round2(ec - ep) : 0;
  const wu = ready ? round2(wc - wp) : 0;
  const rent = Number(room?.rent) || 0;
  const eCost = round2(Math.max(0, eu) * electric);
  const wCost = round2(Math.max(0, wu) * water);
  const total = round2(rent + eCost + wCost);
  const tenants = room ? billableTenants(room) : [];
  let problem = "";
  if (allRooms) {
    if (!(electric > 0 && water > 0)) problem = "Save the electricity and water rates first.";
    else if (!ready) problem = "Enter all four meter readings.";
    else if (eu < 0 || wu < 0) problem = "A current reading can't be lower than the previous one.";
    else if (!roomsSorted().some((r) => billableTenants(r).length && Number(r.rent) > 0)) problem = "No room has both rent set and tenants assigned.";
  } else {
    if (!room) problem = "Choose a room.";
    else if (!(rent > 0)) problem = `Set the rent for ${room.name} in Manage Rooms first.`;
    else if (!(electric > 0 && water > 0)) problem = "Save the electricity and water rates first.";
    else if (!ready) problem = "Enter all four meter readings.";
    else if (eu < 0 || wu < 0) problem = "A current reading can't be lower than the previous one.";
    else if (!tenants.length) problem = `${room.name} has no tenants to bill.`;
  }
  return { room, allRooms, ep, ec, wp, wc, eu, wu, rent, eCost, wCost, total, tenants, electric, water, problem };
}

function sharesOf(c) {
  const n = c.tenants.length;
  if (!n) return [];
  const r = split(c.rent, n), w = split(c.wCost, n), e = split(c.eCost, n);
  return c.tenants.map((tenant, i) => ({ tenant, rent: r[i], water: w[i], electricity: e[i], total: round2(r[i] + w[i] + e[i]) }));
}

function renderCalc() {
  const c = calcReading();
  const box = $("#mrCalc");
  if (c.allRooms) {
    if (!c.problem && c.eu >= 0 && c.wu >= 0 && c.electric > 0 && c.water > 0) {
      const eligible = roomsSorted().filter((r) => billableTenants(r).length && Number(r.rent) > 0);
      const line = (label, value) => `<div class="calc-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
      box.innerHTML =
        line(`Electricity · ${c.eu} kWh × ${peso(c.electric)}`, peso(c.eCost)) +
        line(`Water · ${c.wu} m³ × ${peso(c.water)}`, peso(c.wCost)) +
        `<span class="calc-note">Each room's own rent is added. Applies to ${eligible.length} room${eligible.length === 1 ? "" : "s"}.</span>`;
    } else {
      box.innerHTML = `<span class="calc-note">${esc(c.problem || "Enter readings to preview the bill.")}</span>`;
    }
    return;
  }
  if (!c.room) {
    box.innerHTML = `<span class="calc-note">The bill will be worked out here.</span>`;
    return;
  }
  const line = (label, value) => `<div class="calc-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const shares = sharesOf(c);
  box.innerHTML =
    line(`Electricity · ${c.eu} kWh × ${peso(c.electric)}`, peso(c.eCost)) +
    line(`Water · ${c.wu} m³ × ${peso(c.water)}`, peso(c.wCost)) +
    line("Rent (from Manage Rooms)", peso(c.rent)) +
    `<div class="calc-line calc-total"><span>Room total</span><strong>${esc(peso(c.total))}</strong></div>` +
    (shares.length
      ? `<span class="calc-note">Divided by ${shares.length} tenant${shares.length === 1 ? "" : "s"}:</span>` +
        shares.map((s) => line(s.tenant.name, peso(s.total))).join("")
      : "") +
    (c.problem ? `<span class="calc-note">${esc(c.problem)}</span>` : "");
}

function fillPrevious() {
  const allRooms = !$("#mrRoom").value;
  const room = rooms.find((r) => r.id === $("#mrRoom").value);
  const month = $("#mrMonth").value;
  if (allRooms) {
    $("#mrElecPrev").value = "";
    $("#mrWaterPrev").value = "";
    $("#mrElecCurr").value = "";
    $("#mrWaterCurr").value = "";
    renderCalc();
    return;
  }
  const existing = room && month ? readings.find((r) => r.roomId === room.id && r.month === month) : null;
  const last = room ? lastReading(room.id, month) : null;
  if (existing) {
    $("#mrElecPrev").value = existing.electricPrev;
    $("#mrElecCurr").value = existing.electricCurr;
    $("#mrWaterPrev").value = existing.waterPrev;
    $("#mrWaterCurr").value = existing.waterCurr;
    $("#mrDue").value = existing.dueDate || "";
  } else {
    $("#mrElecPrev").value = last ? last.electricCurr : "";
    $("#mrWaterPrev").value = last ? last.waterCurr : "";
    $("#mrElecCurr").value = "";
    $("#mrWaterCurr").value = "";
  }
  renderCalc();
}

$("#mrRoom").addEventListener("change", fillPrevious);
$("#mrMonth").addEventListener("change", fillPrevious);
["mrElecPrev", "mrElecCurr", "mrWaterPrev", "mrWaterCurr"].forEach((id) => $(`#${id}`).addEventListener("input", renderCalc));

$("#readingForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#mrError");
  const showErr = (m) => { err.textContent = m; err.hidden = false; };
  err.hidden = true;

  const c = calcReading();
  const month = $("#mrMonth").value;
  const due = $("#mrDue").value;

  if (c.allRooms) {
    if (!(c.electric > 0 && c.water > 0)) return showErr("Save the electricity and water rates first.");
    const ep = readNum("mrElecPrev"), ec = readNum("mrElecCurr"), wp = readNum("mrWaterPrev"), wc = readNum("mrWaterCurr");
    if (![ep, ec, wp, wc].every(Number.isFinite)) return showErr("Enter all four meter readings.");
    const eu = round2(ec - ep), wu = round2(wc - wp);
    if (eu < 0 || wu < 0) return showErr("A current reading can't be lower than the previous one.");
    if (!month) return showErr("Choose the month of this bill.");
    if (!due) return showErr("Choose the due date of this bill.");

    const eCost = round2(eu * c.electric), wCost = round2(wu * c.water);
    const eligible = [], skipped = [];
    for (const room of roomsSorted()) {
      const tenants = billableTenants(room);
      const rent = Number(room.rent) || 0;
      if (!(rent > 0)) skipped.push(`${room.name} (no rent set)`);
      else if (!tenants.length) skipped.push(`${room.name} (no tenants)`);
      else eligible.push({ room, tenants, rent });
    }
    if (!eligible.length) return showErr("No room is ready. Set rent and add tenants first.");

    const people = eligible.reduce((n, x) => n + x.tenants.length, 0);
    const ok = await confirmDialog({
      title: `Apply to ${eligible.length} room${eligible.length === 1 ? "" : "s"}?`,
      text: `Every room gets ${eu} kWh and ${wu} m³ for ${monthLabel(month)}, with its own rent, divided among its tenants (${people} in total).${skipped.length ? ` Skipped: ${skipped.join(", ")}.` : ""} Existing saved bills for this month are replaced.`,
      okLabel: "Apply",
    });
    if (!ok) return;

    await run($("#mrSubmit"), async () => {
      const batch = writeBatch(db);
      const note = `${monthLabel(month)}: electricity ${eu} kWh, water ${wu} m³`;
      for (const { room, tenants, rent } of eligible) {
        const last = lastReading(room.id, month);
        const existing = readings.find((r) => r.roomId === room.id && r.month === month);
        const prevE = last ? Number(last.electricCurr) || 0 : 0;
        const prevW = last ? Number(last.waterCurr) || 0 : 0;
        const roomC = { rent, wCost, eCost, tenants };
        const total = round2(rent + eCost + wCost);
        const readingRef = existing ? doc(db, "meterReadings", existing.id) : doc(collection(db, "meterReadings"));
        batch.set(readingRef, {
          roomId: room.id, roomName: room.name, month,
          electricPrev: prevE, electricCurr: round2(prevE + eu), electricUsed: eu, electricRate: c.electric, electricCost: eCost,
          waterPrev: prevW, waterCurr: round2(prevW + wu), waterUsed: wu, waterRate: c.water, waterCost: wCost,
          rent, total, dueDate: due || "",
          tenants: tenants.map((t) => ({ uid: t.uid, name: t.name })),
          createdAt: existing?.createdAt || serverTimestamp(), updatedAt: serverTimestamp(), createdBy: adminEmail,
        });
        for (const s of sharesOf(roomC)) {
          batch.set(doc(db, "billTemplates", s.tenant.uid), {
            userId: s.tenant.uid, userName: s.tenant.name, roomId: room.id, roomName: room.name, month,
            rent: s.rent, water: s.water, electricity: s.electricity, other: 0, total: s.total,
            dueDate: due || "", note, readingId: readingRef.id, sent: false,
            updatedAt: serverTimestamp(), updatedBy: adminEmail,
          });
        }
      }
      await batch.commit();
      toast(`Applied to ${eligible.length} room${eligible.length === 1 ? "" : "s"} (${people} tenants).`, "success");
      $("#readingForm").reset();
      $("#mrMonth").value = localMonth();
      renderReadingRooms();
      fillPrevious();
    });
    return;
  }

  if (c.problem) return showErr(c.problem);
  if (!month) return showErr("Choose the month of this bill.");
  if (!due) return showErr("Choose the due date of this bill.");

  const existing = readings.find((r) => r.roomId === c.room.id && r.month === month);
  const count = c.tenants.length;
  const ok = await confirmDialog({
    title: `Save settings for ${c.room.name}?`,
    text: `${existing ? `This replaces what was saved for ${monthLabel(month)}. ` : ""}Room total ${peso(c.total)} will be divided among ${count} tenant${count === 1 ? "" : "s"}. Their shares will fill in automatically on User Bills.`,
    okLabel: "Save",
  });
  if (!ok) return;

  await run($("#mrSubmit"), async () => {
    const shares = sharesOf(c);
    const note = `${monthLabel(month)}: electricity ${c.eu} kWh, water ${c.wu} m³`;
    const batch = writeBatch(db);
    const readingRef = existing ? doc(db, "meterReadings", existing.id) : doc(collection(db, "meterReadings"));
    batch.set(readingRef, {
      roomId: c.room.id, roomName: c.room.name, month,
      electricPrev: c.ep, electricCurr: c.ec, electricUsed: c.eu, electricRate: c.electric, electricCost: c.eCost,
      waterPrev: c.wp, waterCurr: c.wc, waterUsed: c.wu, waterRate: c.water, waterCost: c.wCost,
      rent: c.rent, total: c.total, dueDate: due || "",
      tenants: c.tenants.map((t) => ({ uid: t.uid, name: t.name })),
      createdAt: existing?.createdAt || serverTimestamp(), updatedAt: serverTimestamp(), createdBy: adminEmail,
    });
    for (const s of shares) {
      batch.set(doc(db, "billTemplates", s.tenant.uid), {
        userId: s.tenant.uid,
        userName: s.tenant.name,
        roomId: c.room.id,
        roomName: c.room.name,
        month,
        rent: s.rent, water: s.water, electricity: s.electricity, other: 0, total: s.total,
        dueDate: due || "",
        note,
        readingId: readingRef.id,
        sent: false,
        updatedAt: serverTimestamp(),
        updatedBy: adminEmail,
      });
    }
    await batch.commit();
    toast(`Saved. ${count} tenant${count === 1 ? "" : "s"} in ${c.room.name} will be filled in on User Bills.`, "success");
    $("#readingForm").reset();
    $("#mrMonth").value = localMonth();
    renderReadingRooms();
    fillPrevious();
  });
});

function renderTemplates() {
  const list = [...templates].sort((a, b) => String(a.roomName).localeCompare(String(b.roomName), undefined, { numeric: true }) || String(a.userName).localeCompare(String(b.userName)));
  $("#tplCount").textContent = list.length;
  $("#tplList").innerHTML = list.length
    ? `<div class="table-wrap"><table>
         <thead><tr><th>Tenant</th><th>Room</th><th>Month</th><th>Rent</th><th>Water</th><th>Electricity</th><th>Total</th><th>Status</th></tr></thead>
         <tbody>${list.map((t) => `<tr>
           <td class="strong">${esc(t.userName || "—")}</td>
           <td>${esc(t.roomName || "—")}</td>
           <td>${esc(monthLabel(t.month))}</td>
           <td>${esc(peso(t.rent))}</td>
           <td>${esc(peso(t.water))}</td>
           <td>${esc(peso(t.electricity))}</td>
           <td class="amount">${esc(peso(t.total))}</td>
           <td><span class="badge ${t.sent ? "paid" : "pending"}">${t.sent ? "Sent" : "Ready to send"}</span></td>
         </tr>`).join("")}</tbody>
       </table></div>`
    : emptyRow("Nothing saved yet", "Save a room bill above and each tenant's share will be listed here.", ICON.card);
}

function renderReadings() {
  const list = [...readings].sort(
    (a, b) => String(b.month).localeCompare(String(a.month)) || toMs(b.createdAt) - toMs(a.createdAt)
  );
  $("#readingCount").textContent = list.length;
  $("#readingList").innerHTML = list.length
    ? `<div class="table-wrap"><table>
         <thead><tr><th>Month</th><th>Room</th><th>Electricity</th><th>Water</th><th>Rent</th><th>Total</th></tr></thead>
         <tbody>${list.map((r) => `<tr>
           <td class="strong">${esc(monthLabel(r.month))}</td>
           <td>${esc(r.roomName || "—")}</td>
           <td>${esc(r.electricUsed)} kWh · ${esc(peso(r.electricCost))}</td>
           <td>${esc(r.waterUsed)} m³ · ${esc(peso(r.waterCost))}</td>
           <td>${esc(peso(r.rent))}</td>
           <td class="amount">${esc(peso(r.total))}</td>
         </tr>`).join("")}</tbody>
       </table></div>`
    : emptyRow("No readings yet", "Saved room bills will be listed here.", ICON.card);
}

function startPage() {
  createDatePicker($("#mrDue"));
  createMonthPicker($("#mrMonth"));
  $("#mrMonth").value = localMonth();
  renderRates(); renderReadingRooms(); renderTemplates(); renderReadings();
  fillPrevious();
  listen("rooms", (items) => { rooms = items; renderReadingRooms(); renderCalc(); });
  listen("settings", (items) => { settings = items; renderRates(); });
  listen("meterReadings", (items) => { readings = items; renderReadings(); });
  listen("billTemplates", (items) => { templates = items; renderTemplates(); });
}