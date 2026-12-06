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

const CATEGORY_LABELS = {
  plumbing: "Plumbing",
  electrical: "Electrical",
  furniture: "Furniture",
  appliance: "Appliance",
  structural: "Structural",
  "cleaning-pests": "Cleaning / pests",
  internet: "Internet",
  other: "Other",
};
const PRIORITIES = ["urgent", "high", "normal", "low"];

let repairs = [];
let filter = "all";

function aiBlock(r) {
  if (!r.aiCategory) return "";
  const priority = PRIORITIES.includes(r.aiPriority) ? r.aiPriority : "normal";
  const label = CATEGORY_LABELS[r.aiCategory] || cap1(String(r.aiCategory));
  return `<div class="ai-row"><span class="badge ${priority}">${cap1(priority)} priority</span><span class="tag">${esc(label)}</span></div>${r.aiSummary ? `<div class="ai-report">${ICON.spark}<div><span class="ai-report-label">AI Summary</span><p>${esc(r.aiSummary)}</p></div></div>` : ""}`;
}

function repairItem(r) {
  const who = r.userName || r.userEmail || "Unknown user";
  const title = r.title || r.issue || r.category || "Repair request";
  const desc = r.description || r.details || "";
  const status = String(r.status);
  return `
    <div class="req-item">
      <div class="avatar-initial">${esc(initials(who))}</div>
      <div class="req-main">
        <div class="req-title">
          <strong>${esc(title)}</strong>
          <span class="badge ${esc(status)}">${esc(cap1(status))}</span>
        </div>
        <span class="req-sub">${esc(who)}${r.roomName ? ` · ${esc(r.roomName)}` : ""} · ${esc(fmtDate(r.createdAt))}</span>
        ${aiBlock(r)}
        ${desc && !r.aiSummary ? `<p class="req-desc">${esc(desc)}</p>` : ""}
        ${r.handledAt ? `<span class="req-meta">${esc(cap1(status))} on ${esc(fmtDate(r.handledAt))}</span>` : ""}
      </div>
    </div>`;
}

function render() {
  const handled = repairs
    .filter((r) => !isPending(r))
    .sort((a, b) => toMs(b.handledAt || b.createdAt) - toMs(a.handledAt || a.createdAt));
  const shown = handled.filter((r) => filter === "all" || r.status === filter);
  $("#historyCount").textContent = shown.length;
  $("#historyList").innerHTML = shown.length
    ? shown.map(repairItem).join("")
    : emptyRow(
        handled.length ? "No matching requests" : "No history yet",
        handled.length ? "Try another filter." : "Requests you confirm or reject will be saved here."
      );
}

$("#historyFilter").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  filter = chip.dataset.filter;
  $$(".chip", $("#historyFilter")).forEach((c) => c.classList.toggle("active", c === chip));
  render();
});

function startPage() {
  render();
  listen("repairRequests", (items) => {
    repairs = items;
    render();
  });
}