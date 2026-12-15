import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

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
const photoOf = (u) => (typeof u?.photo === "string" && u.photo.startsWith("data:image/") ? u.photo : "");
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
  let adminData = null;
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    adminData = snap.exists() ? snap.data() : null;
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
    $("#adminName").textContent = adminData?.fullName || user.displayName || "Administrator";
    profileImg.src = photoOf(adminData) || user.photoURL || DEFAULT_AVATAR;
    startPage();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeProfileMenu();
});

let payments = [];
let year = new Date().getFullYear();
let yearTouched = false;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const paidDate = (p) => {
  const ts = p.paidAt || p.createdAt;
  if (!ts) return new Date();
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(toMs(ts));
  return Number.isNaN(d.getTime()) ? null : d;
};

function totals() {
  const byMonth = new Map();
  const byYear = new Map();
  let all = 0;
  for (const p of payments) {
    const amount = Number(p.amount) || 0;
    const d = paidDate(p);
    if (!d || !(amount > 0)) continue;
    all += amount;
    const y = d.getFullYear();
    byYear.set(y, (byYear.get(y) || 0) + amount);
    const key = `${y}-${d.getMonth()}`;
    byMonth.set(key, (byMonth.get(key) || 0) + amount);
  }
  return { byMonth, byYear, all };
}

const compact = (n) => {
  const v = Number(n) || 0;
  if (v >= 1000000) return `₱${+(v / 1000000).toFixed(1)}M`;
  if (v >= 1000) return `₱${+(v / 1000).toFixed(1)}k`;
  return `₱${Math.round(v)}`;
};

const niceMax = (v) => {
  if (v <= 0) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * p;
};

const TREND_ICON = {
  up: svg('<path d="M7 17 17 7M9 7h8v8"/>'),
  down: svg('<path d="M7 7l10 10M17 9v8H9"/>'),
  flat: svg('<path d="M5 12h14"/>'),
};

function trend(cur, prev, against) {
  if (!(prev > 0)) {
    if (cur > 0) return `<span class="trend up">${TREND_ICON.up}New</span>`;
    return `<span class="trend flat">${TREND_ICON.flat}No change</span>`;
  }
  const pct = ((cur - prev) / prev) * 100;
  if (Math.abs(pct) < 0.05) return `<span class="trend flat">${TREND_ICON.flat}0% ${esc(against)}</span>`;
  const up = pct > 0;
  return `<span class="trend ${up ? "up" : "down"}">${up ? TREND_ICON.up : TREND_ICON.down}${up ? "+" : "−"}${Math.abs(pct).toFixed(1)}% ${esc(against)}</span>`;
}

function kpi({ label, value, sub, badge = "" }) {
  return `<div class="stat-card"><div class="stat-top"><div class="stat-label">${esc(label)}</div>${badge}</div><div class="stat-value">${esc(value)}</div><div class="stat-sub">${esc(sub)}</div></div>`;
}

function emptyChart(host, text) {
  host.innerHTML = `<div class="chart-empty">${svg('<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>')}<span>${esc(text)}</span></div>`;
}

function placeTip(host, svgEl, tip, vw, vh, px, py, label, value) {
  const box = svgEl.getBoundingClientRect();
  const hostBox = host.getBoundingClientRect();
  tip.innerHTML = `<span class="chart-tip-label">${esc(label)}</span><span class="chart-tip-value">${esc(peso(value))}</span>`;
  tip.style.left = `${box.left - hostBox.left + (px / vw) * box.width}px`;
  tip.style.top = `${box.top - hostBox.top + (py / vh) * box.height}px`;
  tip.classList.add("on");
}

function gridLines(W, H, L, R, T, B, max, y) {
  let out = "";
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    out += `<line class="chart-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="chart-axis" x="${L - 10}" y="${y(v) + 4}" text-anchor="end">${compact(v)}</text>`;
  }
  return out;
}

function lineChart(host, labels, values, tipLabels) {
  const W = 760, H = 400, L = 64, R = 24, T = 24, B = 44;
  const n = labels.length;
  const nums = values.filter((v) => v !== null);
  if (!nums.length || nums.every((v) => v === 0)) return emptyChart(host, "No income recorded for this period yet.");
  const max = niceMax(Math.max(...nums));
  const x = (i) => (n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1));
  const y = (v) => T + (H - T - B) * (1 - v / max);

  const xl = labels.map((t, i) => `<text class="chart-axis" x="${x(i)}" y="${H - 12}" text-anchor="middle">${esc(t)}</text>`).join("");
  const pts = values.map((v, i) => (v === null ? null : [x(i), y(v)]));
  const real = pts.filter(Boolean);
  const path = real.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
  const area = real.length > 1 ? `${path} L${real[real.length - 1][0].toFixed(1)} ${H - B} L${real[0][0].toFixed(1)} ${H - B} Z` : "";
  const lastIdx = pts.map((p, i) => (p ? i : -1)).filter((i) => i >= 0).pop();
  const dots = pts.map((p, i) => (p ? `<circle class="chart-dot${i === lastIdx ? " latest" : ""}" data-i="${i}" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="5"/>` : "")).join("");

  host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income line chart">
      <defs><linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4f46e5" stop-opacity="0.24"/><stop offset="1" stop-color="#4f46e5" stop-opacity="0"/></linearGradient></defs>
      ${gridLines(W, H, L, R, T, B, max, y)}${xl}
      ${area ? `<path class="chart-area" d="${area}"/>` : ""}
      ${real.length > 1 ? `<path class="chart-line" d="${path}"/>` : ""}
      <line class="chart-guide" x1="0" x2="0" y1="${T}" y2="${H - B}"/>
      ${dots}
    </svg><div class="chart-tip"></div>`;

  const svgEl = $("svg", host);
  const tip = $(".chart-tip", host);
  const guide = $(".chart-guide", host);
  const circles = $$(".chart-dot", host);
  const idxs = pts.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);

  const show = (clientX) => {
    const box = svgEl.getBoundingClientRect();
    const vx = ((clientX - box.left) / box.width) * W;
    let best = idxs[0];
    for (const i of idxs) if (Math.abs(x(i) - vx) < Math.abs(x(best) - vx)) best = i;
    circles.forEach((c) => c.classList.toggle("on", Number(c.dataset.i) === best));
    guide.setAttribute("x1", x(best));
    guide.setAttribute("x2", x(best));
    guide.classList.add("on");
    placeTip(host, svgEl, tip, W, H, x(best), y(values[best]), tipLabels[best], values[best]);
  };
  const hide = () => {
    circles.forEach((c) => c.classList.remove("on"));
    guide.classList.remove("on");
    tip.classList.remove("on");
  };
  svgEl.addEventListener("pointermove", (e) => show(e.clientX));
  svgEl.addEventListener("pointerleave", hide);
}

function barChart(host, labels, values, tipLabels) {
  const W = 460, H = 400, L = 60, R = 16, T = 32, B = 44;
  const n = labels.length;
  if (!n || values.every((v) => v === 0)) return emptyChart(host, "No yearly income recorded yet.");
  const max = niceMax(Math.max(...values));
  const y = (v) => T + (H - T - B) * (1 - v / max);
  const band = (W - L - R) / n;
  const bw = Math.min(band * 0.56, 72);
  const cx = (i) => L + band * i + band / 2;

  const bars = values.map((v, i) => {
    const top = y(v);
    const h = Math.max(H - B - top, v > 0 ? 3 : 0);
    return `<rect class="chart-bar" data-i="${i}" x="${(cx(i) - bw / 2).toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="8"/>` +
      (v > 0 ? `<text class="chart-bar-value" x="${cx(i).toFixed(1)}" y="${(H - B - h - 8).toFixed(1)}" text-anchor="middle">${compact(v)}</text>` : "");
  }).join("");
  const xl = labels.map((t, i) => `<text class="chart-axis" x="${cx(i).toFixed(1)}" y="${H - 12}" text-anchor="middle">${esc(t)}</text>`).join("");

  host.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Yearly income bar chart">
      <defs><linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6366f1"/><stop offset="1" stop-color="#4338ca"/></linearGradient></defs>
      ${gridLines(W, H, L, R, T, B, max, y)}${xl}${bars}
    </svg><div class="chart-tip"></div>`;

  const svgEl = $("svg", host);
  const tip = $(".chart-tip", host);
  const rects = $$(".chart-bar", host);
  rects.forEach((r) => {
    const i = Number(r.dataset.i);
    r.addEventListener("pointerenter", () => {
      r.classList.add("on");
      placeTip(host, svgEl, tip, W, H, cx(i), y(values[i]), tipLabels[i], values[i]);
    });
    r.addEventListener("pointerleave", () => {
      r.classList.remove("on");
      tip.classList.remove("on");
    });
  });
}

function renderYearSelect(byYear) {
  const now = new Date().getFullYear();
  const years = new Set([now, ...byYear.keys()]);
  const list = [...years].sort((a, b) => b - a);
  if (!list.includes(year)) year = now;
  $("#yearSelect").innerHTML = list.map((y) => `<option value="${y}"${y === year ? " selected" : ""}>${y}</option>`).join("");
}

function render() {
  const { byMonth, byYear, all } = totals();
  const now = new Date();
  const thisYear = now.getFullYear();
  const thisMonth = now.getMonth();
  renderYearSelect(byYear);

  const curMonth = byMonth.get(`${thisYear}-${thisMonth}`) || 0;
  const prevMonth = thisMonth === 0 ? byMonth.get(`${thisYear - 1}-11`) || 0 : byMonth.get(`${thisYear}-${thisMonth - 1}`) || 0;
  const curYear = byYear.get(thisYear) || 0;
  const prevYear = byYear.get(thisYear - 1) || 0;

  const monthValues = MONTH_SHORT.map((_, m) => (year === thisYear && m > thisMonth ? null : byMonth.get(`${year}-${m}`) || 0));
  let bestM = -1;
  monthValues.forEach((v, m) => { if (v !== null && v > 0 && (bestM < 0 || v > monthValues[bestM])) bestM = m; });
  const selectedTotal = monthValues.reduce((n, v) => n + (v || 0), 0);

  $("#anStats").innerHTML =
    kpi({ label: "This month", value: peso(curMonth), sub: `${MONTH_LONG[thisMonth]} ${thisYear}`, badge: trend(curMonth, prevMonth, "vs last month") }) +
    kpi({ label: "This year", value: peso(curYear), sub: String(thisYear), badge: trend(curYear, prevYear, "vs last year") }) +
    kpi({ label: `Best month in ${year}`, value: bestM >= 0 ? peso(monthValues[bestM]) : "—", sub: bestM >= 0 ? MONTH_LONG[bestM] : "No income yet" }) +
    kpi({ label: "All time", value: peso(all), sub: `${peso(selectedTotal)} in ${year}` });

  $("#monthSubtitle").textContent = `${peso(selectedTotal)} collected in ${year}`;
  lineChart($("#monthChart"), MONTH_SHORT, monthValues, MONTH_LONG.map((m) => `${m} ${year}`));

  const years = [...byYear.keys()];
  const first = Math.min(thisYear - 1, ...(years.length ? years : [thisYear]));
  const labels = [];
  for (let y = first; y <= thisYear; y++) labels.push(y);
  $("#yearSubtitle").textContent = `${peso(all)} all time`;
  barChart($("#yearChart"), labels.map(String), labels.map((y) => byYear.get(y) || 0), labels.map((y) => `Year ${y}`));
}

$("#yearSelect").addEventListener("change", (e) => {
  year = Number(e.target.value);
  yearTouched = true;
  render();
});

function startPage() {
  render();
  listen("payments", (items) => {
    payments = items;
    render();
  });
  listen("paymentProofs", (items) => {
    const n = items.filter(isPending).length;
    const badge = $("#countProofs");
    badge.textContent = n;
    badge.hidden = !n;
  });
}