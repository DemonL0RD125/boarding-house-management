import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, doc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "index.html";

const $ = (sel, root = document) => root.querySelector(sel);

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const peso = (n) =>
  "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const compact = (n) => {
  const v = Number(n) || 0;
  if (v >= 1_000_000) return `₱${+(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1_000) return `₱${+(v / 1_000).toFixed(1)}k`;
  return `₱${Math.round(v)}`;
};

const toMs = (ts) => {
  if (!ts) return Date.now();
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (ts.seconds) return ts.seconds * 1000;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) ? 0 : t;
};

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
  setTimeout(() => { el.classList.remove("show"); setTimeout(() => el.remove(), 300); }, 3800);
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

const profileMenu = $("#profileMenu");
const profileBtn = $("#profileBtn");

profileBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  profileMenu.hidden = !profileMenu.hidden;
  profileBtn.setAttribute("aria-expanded", String(!profileMenu.hidden));
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".profile-wrap")) {
    profileMenu.hidden = true;
    profileBtn.setAttribute("aria-expanded", "false");
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    profileMenu.hidden = true;
    profileBtn.setAttribute("aria-expanded", "false");
  }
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
          ? `Can't read "${name}": permission denied.`
          : `Could not load ${name}: ${err.message}`,
        "error"
      );
    }
  );
}

let payments = [];
let selectedYear = new Date().getFullYear();

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG  = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const paidDate = (p) => {
  const ts = p.paidAt || p.createdAt;
  if (!ts) return null;
  const d = typeof ts.toDate === "function" ? ts.toDate() : new Date(toMs(ts));
  return Number.isNaN(d.getTime()) ? null : d;
};

function buildTotals() {
  const byMonth = new Map();
  const byYear  = new Map();
  let all = 0;
  for (const p of payments) {
    const amount = Number(p.amount) || 0;
    const d = paidDate(p);
    if (!d || !(amount > 0)) continue;
    all += amount;
    const y = d.getFullYear();
    byYear.set(y, (byYear.get(y) || 0) + amount);
    byMonth.set(`${y}-${d.getMonth()}`, (byMonth.get(`${y}-${d.getMonth()}`) || 0) + amount);
  }
  return { byMonth, byYear, all };
}

const niceMax = (v) => {
  if (v <= 0) return 1000;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const f = v / p;
  const step = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return step * p;
};

const svgNS = "http://www.w3.org/2000/svg";

function lineChart(host, labels, values, tipLabels) {
  host.innerHTML = "";
  const nums = values.filter((v) => v !== null && v > 0);

  if (!nums.length) {
    host.innerHTML = `<div class="chart-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/></svg>No income recorded for this period yet.</div>`;
    return;
  }

  const W = 700, H = 280, L = 80, R = 16, T = 20, B = 40;  const n = labels.length;
  const max = niceMax(Math.max(...nums));
  const xPos = (i) => n === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (n - 1);
  const yPos = (v) => T + (H - T - B) * (1 - v / max);

  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Income line chart");

  const defs = document.createElementNS(svgNS, "defs");
  defs.innerHTML = `<linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#4f46e5" stop-opacity="0.28"/>
    <stop offset="0.7" stop-color="#4f46e5" stop-opacity="0.06"/>
    <stop offset="1" stop-color="#4f46e5" stop-opacity="0"/>
  </linearGradient>`;
  svg.append(defs);

  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    const gy = yPos(v);
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("class", "chart-grid");
    line.setAttribute("x1", L); line.setAttribute("x2", W - R);
    line.setAttribute("y1", gy); line.setAttribute("y2", gy);
    svg.append(line);
    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("class", "chart-axis");
    text.setAttribute("x", L - 10); text.setAttribute("y", gy + 5);
    text.setAttribute("text-anchor", "end");
    text.setAttribute("font-size", "16");
    text.setAttribute("font-weight", "700");
    text.textContent = compact(v);
    svg.append(text);
  }

  labels.forEach((lbl, i) => {
    if (n > 12 && i % 2 !== 0) return;
    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("class", "chart-axis");
    text.setAttribute("x", xPos(i)); text.setAttribute("y", H - 10);
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "16");
    text.setAttribute("font-weight", "700");
    text.textContent = lbl;
    svg.append(text);
  });

  const pts = values.map((v, i) => (v === null ? null : [xPos(i), yPos(v)]));
  const real = pts.filter(Boolean);

  if (real.length > 1) {
    const pathD = real.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(" ");
    const areaD = `${pathD} L${real[real.length-1][0].toFixed(1)} ${H-B} L${real[0][0].toFixed(1)} ${H-B} Z`;
    const area = document.createElementNS(svgNS, "path");
    area.setAttribute("class", "chart-area"); area.setAttribute("d", areaD);
    svg.append(area);
    const line = document.createElementNS(svgNS, "path");
    line.setAttribute("class", "chart-line"); line.setAttribute("d", pathD);
    svg.append(line);
  }

  const guide = document.createElementNS(svgNS, "line");
  guide.setAttribute("class", "chart-guide");
  guide.setAttribute("x1", 0); guide.setAttribute("x2", 0);
  guide.setAttribute("y1", T); guide.setAttribute("y2", H - B);
  svg.append(guide);

  const circles = pts.map((p, i) => {
    if (!p) return null;
    const c = document.createElementNS(svgNS, "circle");
    c.setAttribute("class", "chart-dot");
    c.setAttribute("cx", p[0].toFixed(1)); c.setAttribute("cy", p[1].toFixed(1));
    c.setAttribute("r", "4.5");
    c.dataset.i = i;
    svg.append(c);
    return c;
  });
  const latest = [...circles].reverse().find(Boolean);
  if (latest) {
    latest.classList.add("latest");
    latest.setAttribute("r", "5.5");
  }

  const tip = document.createElement("div");
  tip.className = "chart-tip";

  host.append(svg, tip);

  const idxs = pts.map((p, i) => p ? i : -1).filter((i) => i >= 0);

  const showTip = (clientX) => {
    const box = svg.getBoundingClientRect();
    const vx = ((clientX - box.left) / box.width) * W;
    let best = idxs[0];
    for (const i of idxs) if (Math.abs(xPos(i) - vx) < Math.abs(xPos(best) - vx)) best = i;
    circles.forEach((c) => c && c.classList.toggle("on", Number(c.dataset.i) === best));
    guide.setAttribute("x1", xPos(best)); guide.setAttribute("x2", xPos(best));
    guide.classList.add("on");
    tip.innerHTML = `<span class="chart-tip-label">${esc(tipLabels[best])}</span><span class="chart-tip-value">${esc(peso(values[best]))}</span>`;
    const hostBox = host.getBoundingClientRect();
    const tipX = box.left - hostBox.left + (xPos(best) / W) * box.width;
    const tipY = box.top  - hostBox.top  + (yPos(values[best]) / H) * box.height;
    tip.style.left = `${tipX}px`;
    tip.style.top  = `${tipY}px`;
    tip.classList.add("on");
  };

  const hideTip = () => {
    circles.forEach((c) => c && c.classList.remove("on"));
    guide.classList.remove("on");
    tip.classList.remove("on");
  };

  svg.addEventListener("pointermove", (e) => showTip(e.clientX));
  svg.addEventListener("pointerleave", hideTip);
}

function barChart(host, labels, values, tipLabels) {
  host.innerHTML = "";
  const nums = values.filter((v) => v > 0);

  if (!nums.length) {
    host.innerHTML = `<div class="chart-empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/></svg>No income recorded yet.</div>`;
    return;
  }

  const W = 700, H = 280, L = 80, R = 16, T = 20, B = 40;  const n = labels.length;
  const max = niceMax(Math.max(...nums));
  const slotW = (W - L - R) / n;
  const barW = Math.min(slotW * 0.46, n <= 3 ? 64 : 44);
  const xCenter = (i) => L + slotW * i + slotW / 2;
  const yPos = (v) => T + (H - T - B) * (1 - v / max);
  const barH = (v) => (H - T - B) * (v / max);

  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("class", "chart-svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", "Yearly income bar chart");

  const defs = document.createElementNS(svgNS, "defs");
  defs.innerHTML = `<linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#818cf8"/>
    <stop offset="1" stop-color="#4f46e5"/>
  </linearGradient>`;
  svg.append(defs);

  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    const gy = yPos(v);
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("class", "chart-grid");
    line.setAttribute("x1", L); line.setAttribute("x2", W - R);
    line.setAttribute("y1", gy); line.setAttribute("y2", gy);
    svg.append(line);
    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("class", "chart-axis");
    text.setAttribute("x", L - 10); text.setAttribute("y", gy + 5);
    text.setAttribute("text-anchor", "end");
    text.setAttribute("font-size", "16");
    text.setAttribute("font-weight", "700");
    text.textContent = compact(v);
    svg.append(text);
  }

  const bars = values.map((v, i) => {
    const bh = barH(v);
    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("class", "chart-bar");
    rect.setAttribute("x", (xCenter(i) - barW / 2).toFixed(1));
    rect.setAttribute("y", (v > 0 ? yPos(v) : H - B - 3).toFixed(1));
    rect.setAttribute("width", barW.toFixed(1));
    rect.setAttribute("height", bh > 0 ? bh.toFixed(1) : "3");
    rect.setAttribute("rx", "8");
    rect.dataset.i = i;
    svg.append(rect);

    if (v > 0) {
      const val = document.createElementNS(svgNS, "text");
      val.setAttribute("class", "chart-bar-value");
      val.setAttribute("x", xCenter(i).toFixed(1));
      val.setAttribute("y", Math.max(16, yPos(v) - 10).toFixed(1));
      val.setAttribute("text-anchor", "middle");
      val.textContent = compact(v);
      svg.append(val);
    }

    const text = document.createElementNS(svgNS, "text");
    text.setAttribute("class", "chart-axis");
    text.setAttribute("x", xCenter(i));
    text.setAttribute("y", H - 10);
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "16");
    text.setAttribute("font-weight", "700");
    text.textContent = labels[i];
    svg.append(text);

    return rect;
  });

  const tip = document.createElement("div");
  tip.className = "chart-tip";
  host.append(svg, tip);

  const showTip = (clientX, clientY) => {
    const box = svg.getBoundingClientRect();
    const vx = ((clientX - box.left) / box.width) * W;
    let best = 0;
    for (let i = 0; i < values.length; i++) {
      if (Math.abs(xCenter(i) - vx) < Math.abs(xCenter(best) - vx)) best = i;
    }
    bars.forEach((b, i) => b.classList.toggle("on", i === best));
    tip.innerHTML = `<span class="chart-tip-label">${esc(tipLabels[best])}</span><span class="chart-tip-value">${esc(peso(values[best]))}</span>`;
    const hostBox = host.getBoundingClientRect();
    tip.style.left = `${box.left - hostBox.left + (xCenter(best) / W) * box.width}px`;
    tip.style.top  = `${box.top  - hostBox.top  + (yPos(values[best]) / H) * box.height}px`;
    tip.classList.add("on");
  };

  const hideTip = () => { bars.forEach((b) => b.classList.remove("on")); tip.classList.remove("on"); };

  svg.addEventListener("pointermove", (e) => showTip(e.clientX, e.clientY));
  svg.addEventListener("pointerleave", hideTip);
}

function renderKpis(byMonth, byYear, all) {
  const now = new Date();
  const thisYear  = now.getFullYear();
  const thisMonth = now.getMonth();
  const prevMonth = thisMonth === 0 ? 11 : thisMonth - 1;
  const prevMonthYear = thisMonth === 0 ? thisYear - 1 : thisYear;

  const thisMonthAmt = byMonth.get(`${thisYear}-${thisMonth}`) || 0;
  const prevMonthAmt = byMonth.get(`${prevMonthYear}-${prevMonth}`) || 0;
  const thisYearAmt  = byYear.get(thisYear) || 0;
  const prevYearAmt  = byYear.get(thisYear - 1) || 0;

  const pct = (a, b) => b > 0 ? ((a - b) / b) * 100 : a > 0 ? 100 : 0;
  const trendPill = (a, b) => {
    const p = pct(a, b);
    if (Math.abs(p) < 0.5) return `<span class="kpi-trend change-flat">— No change</span>`;
    const up = p > 0;
    const arrow = up
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>`;
    return `<span class="kpi-trend ${up ? "change-up" : "change-down"}">${arrow}${Math.abs(p).toFixed(1)}% vs prior</span>`;
  };

  const iconChart = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 15 4-5 3 3 5-7"/></svg>`;
  const iconCal   = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`;
  const iconStar  = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l3.1 6.3L22 9.3l-5 4.9 1.2 6.9L12 17.7l-6.2 3.4L7 14.2 2 9.3l6.9-1z"/></svg>`;
  const iconTotal = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/></svg>`;

  const monthValues = MONTH_SHORT.map((_, m) => {
    if (selectedYear === thisYear && m > thisMonth) return null;
    return byMonth.get(`${selectedYear}-${m}`) || 0;
  });
  let bestM = -1;
  monthValues.forEach((v, m) => { if (v !== null && v > 0 && (bestM < 0 || v > monthValues[bestM])) bestM = m; });

  $("#anStats").innerHTML = `
    <article class="kpi-card kpi-hero">
      <div class="kpi-top">
        <span class="kpi-icon">${iconChart}</span>
      </div>
      <div>
        <div class="kpi-label">This month</div>
        <div class="kpi-value">${esc(peso(thisMonthAmt))}</div>
      </div>
      <div class="kpi-meta">
        <span class="kpi-sub">${esc(MONTH_LONG[thisMonth])} ${thisYear}</span>
        ${trendPill(thisMonthAmt, prevMonthAmt)}
      </div>
    </article>
    <article class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-icon kpi-icon-violet">${iconCal}</span>
        ${trendPill(thisYearAmt, prevYearAmt)}
      </div>
      <div class="kpi-label">This year</div>
      <div class="kpi-value">${esc(peso(thisYearAmt))}</div>
      <div class="kpi-sub">${thisYear}</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-icon kpi-icon-emerald">${iconStar}</span>
      </div>
      <div class="kpi-label">Best month in ${selectedYear}</div>
      <div class="kpi-value">${bestM >= 0 ? esc(peso(monthValues[bestM])) : "—"}</div>
      <div class="kpi-sub">${bestM >= 0 ? esc(MONTH_LONG[bestM]) : "No income yet"}</div>
    </article>
    <article class="kpi-card">
      <div class="kpi-top">
        <span class="kpi-icon kpi-icon-amber">${iconTotal}</span>
      </div>
      <div class="kpi-label">All time</div>
      <div class="kpi-value">${esc(peso(all))}</div>
      <div class="kpi-sub">All recorded payments</div>
    </article>`;
}

function renderYearSelect(byYear) {
  const now = new Date().getFullYear();
  const years = new Set([now, ...byYear.keys()]);
  const list = [...years].sort((a, b) => b - a);
  if (!list.includes(selectedYear)) selectedYear = now;
  $("#yearSelect").innerHTML = list.map((y) => `<option value="${y}"${y === selectedYear ? " selected" : ""}>${y}</option>`).join("");
}

function renderMonthChart(byMonth) {
  const now = new Date();
  const thisYear  = now.getFullYear();
  const thisMonth = now.getMonth();
  const monthValues = MONTH_SHORT.map((_, m) => {
    if (selectedYear === thisYear && m > thisMonth) return null;
    return byMonth.get(`${selectedYear}-${m}`) || 0;
  });
  const total = monthValues.reduce((n, v) => n + (v || 0), 0);
  $("#monthSubtitle").textContent = `Total ${esc(peso(total))} in ${selectedYear}`;
  lineChart(
    $("#monthChart"),
    MONTH_SHORT,
    monthValues,
    MONTH_LONG.map((m) => `${m} ${selectedYear}`)
  );
}

function renderYearChart(byYear) {
  const now = new Date().getFullYear();
  const years = new Set([now, ...byYear.keys()]);
  const list = [...years].sort((a, b) => a - b);
  const values = list.map((y) => byYear.get(y) || 0);
  const total = values.reduce((n, v) => n + v, 0);
  $("#yearSubtitle").textContent = `${list.length} year${list.length === 1 ? "" : "s"} tracked · ${esc(peso(total))} total`;
  barChart(
    $("#yearChart"),
    list.map(String),
    values,
    list.map((y) => `Year ${y}`)
  );
}



function render() {
  const { byMonth, byYear, all } = buildTotals();
  renderYearSelect(byYear);
  renderKpis(byMonth, byYear, all);
  renderMonthChart(byMonth);
  renderYearChart(byYear);
}

$("#yearSelect").addEventListener("change", (e) => {
  selectedYear = Number(e.target.value);
  const { byMonth, byYear, all } = buildTotals();
  renderKpis(byMonth, byYear, all);
  renderMonthChart(byMonth);
});

function startPage() {
  render();
  listen("payments", (items) => { payments = items; render(); });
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
        text: `${user.email || "This account"} is not an admin.`,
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
  $("#adminEmail").textContent = user.email || "—";
  if (user.photoURL) profileImg.src = user.photoURL;
  startPage();
});
