import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { collection, doc, getDoc, onSnapshot } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "admin/index.html";
const MAX_ROWS = 300;

const $ = (id) => document.getElementById(id);
const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const toDate = (ts) => (ts && typeof ts.toDate === "function" ? ts.toDate() : null);
const fmtDate = (ts) => {
  const d = toDate(ts);
  return d ? d.toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "-";
};
const timeOf = (ts) => {
  const d = toDate(ts);
  return d ? d.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : "-";
};
const dayOf = (ts) => {
  const d = toDate(ts);
  return d ? d.toLocaleDateString("en-PH", { dateStyle: "medium" }) : "-";
};
const secs = (ts) => toDate(ts)?.getTime() || 0;

const stayLabel = (from, to) => {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
};

const initials = (s) =>
  String(s || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

const joinParts = (parts) => parts.map((p) => String(p || "").trim()).filter(Boolean).join(" ");
const userName = (u) =>
  u.name || u.fullName || u.fullname || joinParts([u.firstName, u.middleName, u.lastName]) || u.displayName || u.username || u.email || "Unknown tenant";

const ageOf = (u) => {
  if (!u.birthDate) return u.age ?? "";
  const b = new Date(u.birthDate + "T00:00:00");
  if (Number.isNaN(b.getTime())) return "";
  const t = new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
};

const emptyRow = (title, text = "") =>
  `<div class="empty-row"><div class="empty-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3h5a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-5"/><path d="M10 17l5-5-5-5"/><path d="M15 12H3"/></svg></div><h4>${esc(title)}</h4>${text ? `<p>${esc(text)}</p>` : ""}</div>`;

const sidebar = $("sidebar");
const overlay = $("overlay");
const openSidebar = () => { sidebar.classList.add("open"); overlay.classList.add("show"); };
const closeSidebar = () => { sidebar.classList.remove("open"); overlay.classList.remove("show"); };
$("menuToggle").addEventListener("click", openSidebar);
overlay.addEventListener("click", closeSidebar);

const doSignOut = async () => {
  try { await signOut(auth); } catch (err) { console.error(err); }
  location.href = LOGIN_PAGE;
};
$("signOutBtn").addEventListener("click", doSignOut);
$("gateSignOut").addEventListener("click", doSignOut);

$("gateLogin").href = LOGIN_PAGE;
const showGate = ({ title, text, login = true, signOutBtn = false }) => {
  $("gateTitle").textContent = title;
  $("gateText").textContent = text;
  $("gateLogin").hidden = !login;
  $("gateSignOut").hidden = !signOutBtn;
  $("gateActions").hidden = !(login || signOutBtn);
  $("gate").hidden = false;
};
const hideGate = () => { $("gate").hidden = true; };

const state = { users: [], logs: [], error: "" };
const gl = { filter: "all", q: "", uid: "" };

const nameFor = (uid, people) => (people.has(uid) ? userName(people.get(uid)) : "Unknown tenant");

const renderTenant = () => {
  if (!gl.uid) return;
  const u = state.users.find((x) => x.id === gl.uid);
  const name = u ? userName(u) : "Unknown tenant";
  const mine = state.logs.filter((l) => l.userId === gl.uid).sort((a, b) => secs(b.timeIn) - secs(a.timeIn));
  const inside = mine.length > 0 && !mine[0].timeOut;
  const done = mine.filter((l) => toDate(l.timeOut) && toDate(l.timeIn));
  const avg = done.length ? done.reduce((sum, l) => sum + (toDate(l.timeOut) - toDate(l.timeIn)), 0) / done.length : 0;
  const lastOut = mine.filter((l) => l.timeOut).sort((a, b) => secs(b.timeOut) - secs(a.timeOut))[0];

  $("tmHead").innerHTML = `<span class="gl-avatar tm-avatar" aria-hidden="true">${esc(initials(name))}</span>
    <div class="tm-id"><div class="tm-name">${esc(name)}</div>
    <div class="gl-sub">Age ${esc(u ? ageOf(u) || "-" : "-")} &bull; ${esc(u?.mobile || "No contact number")}</div></div>
    <span class="badge ${inside ? "available" : ""}">${inside ? "Inside now" : "Out"}</span>`;

  const stats = [
    ["Status", inside ? "Inside" : "Out"],
    ["Total visits", mine.length],
    ["Last time in", mine[0] ? fmtDate(mine[0].timeIn) : "-"],
    ["Last time out", lastOut ? fmtDate(lastOut.timeOut) : "-"],
    ["Average stay", done.length ? stayLabel(0, avg) : "-"],
  ];
  $("tmStats").innerHTML = stats.map(([label, value]) => `<div class="tm-stat"><span>${label}</span><strong>${esc(value)}</strong></div>`).join("");

  $("tmList").innerHTML = mine.length
    ? `<div class="gl-row gl-headrow" aria-hidden="true"><span>Date</span><span>Time in</span><span>Time out</span><span>Stayed</span><span>Status</span></div>` +
      mine.slice(0, MAX_ROWS).map((l) => {
        const tin = toDate(l.timeIn);
        const tout = toDate(l.timeOut);
        const out = !!l.timeOut;
        const outText = !out ? "Still inside" : tin && tout && tin.toDateString() === tout.toDateString() ? timeOf(l.timeOut) : `${dayOf(l.timeOut)}, ${timeOf(l.timeOut)}`;
        return `<div class="gl-row">
          <div class="gl-cell gl-date" data-label="Date">${esc(dayOf(l.timeIn))}</div>
          <div class="gl-cell" data-label="Time in">${esc(timeOf(l.timeIn))}</div>
          <div class="gl-cell" data-label="Time out">${esc(outText)}</div>
          <div class="gl-cell" data-label="Stayed">${out && tin && tout ? stayLabel(tin, tout) : "-"}</div>
          <span class="badge ${out ? "" : "available"}">${out ? "Out" : "Inside"}</span>
        </div>`;
      }).join("")
    : emptyRow("No time in or out records for this tenant");
};

const openTenant = (uid) => {
  gl.uid = uid;
  $("glMain").hidden = true;
  $("glDetail").hidden = false;
  $("pageTitle").textContent = "Time Monitoring";
  renderTenant();
  window.scrollTo({ top: 0 });
};

const closeTenant = () => {
  gl.uid = "";
  $("glDetail").hidden = true;
  $("glMain").hidden = false;
  $("pageTitle").textContent = "Gate Logs";
  renderLogs();
};

const renderLogs = () => {
  renderTenant();
  const people = new Map(state.users.map((u) => [u.id, u]));
  const logs = [...state.logs].sort((a, b) => secs(b.timeIn) - secs(a.timeIn));
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const isToday = (l) => {
    const d = toDate(l.timeIn);
    return !!d && d >= midnight;
  };
  const inside = logs.filter((l) => !l.timeOut).length;
  const today = logs.filter(isToday).length;

  $("glInside").textContent = `${inside} inside now`;
  $("glToday").textContent = `${today} timed in today`;
  $("countInside").hidden = !inside;
  $("countInside").textContent = inside;

  if (state.error) {
    $("glList").innerHTML = emptyRow("Could not load gate logs", state.error);
    return;
  }

  const q = gl.q.trim().toLowerCase();
  const rows = logs.filter((l) => {
    if (gl.filter === "inside" && l.timeOut) return false;
    if (gl.filter === "out" && !l.timeOut) return false;
    if (gl.filter === "today" && !isToday(l)) return false;
    return !q || nameFor(l.userId, people).toLowerCase().includes(q);
  });

  if (!rows.length) {
    $("glList").innerHTML = emptyRow(logs.length ? "No matching records" : "No gate activity yet", logs.length ? "" : "Time in and out records will show up here after tenants scan the gate QR.");
    return;
  }

  $("glList").innerHTML =
    `<div class="gl-row gl-headrow" aria-hidden="true"><span>Tenant</span><span>Time in</span><span>Time out</span><span>Stayed</span><span>Status</span></div>` +
    rows.slice(0, MAX_ROWS).map((l) => {
      const u = people.get(l.userId);
      const name = nameFor(l.userId, people);
      const out = !!l.timeOut;
      const tin = toDate(l.timeIn);
      const tout = toDate(l.timeOut);
      const stay = out && tin && tout ? stayLabel(tin, tout) : "-";
      return `<div class="gl-row" data-uid="${esc(l.userId)}" role="button" tabindex="0" title="Open time monitoring">
        <div class="gl-who"><span class="gl-avatar" aria-hidden="true">${esc(initials(name))}</span>
          <div class="gl-id"><div class="gl-name">${esc(name)}</div><div class="gl-sub">${esc(u?.mobile || "No contact number")}</div></div></div>
        <div class="gl-cell" data-label="Time in">${esc(fmtDate(l.timeIn))}</div>
        <div class="gl-cell" data-label="Time out">${out ? esc(fmtDate(l.timeOut)) : "Still inside"}</div>
        <div class="gl-cell" data-label="Stayed">${stay}</div>
        <span class="badge ${out ? "" : "available"}">${out ? "Out" : "Inside"}</span>
      </div>`;
    }).join("");
};

$("glFilter").addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (!chip) return;
  gl.filter = chip.dataset.filter;
  [...$("glFilter").querySelectorAll(".chip")].forEach((c) => c.classList.toggle("active", c === chip));
  renderLogs();
});

$("glSearch").addEventListener("input", (e) => {
  gl.q = e.target.value;
  renderLogs();
});

$("glList").addEventListener("click", (e) => {
  const row = e.target.closest("[data-uid]");
  if (row) openTenant(row.dataset.uid);
});

$("glList").addEventListener("keydown", (e) => {
  const row = e.target.closest("[data-uid]");
  if (row && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openTenant(row.dataset.uid);
  }
});

$("glBack").addEventListener("click", closeTenant);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeSidebar();
    if (gl.uid) closeTenant();
  }
});

const listen = (name, key) =>
  onSnapshot(
    collection(db, name),
    (snap) => {
      state[key] = snap.docs.map((d) => ({ ...d.data(), id: d.id }));
      renderLogs();
    },
    (err) => {
      console.error(`[${name}]`, err);
      state.error = err.code === "permission-denied" ? `Can't read "${name}": permission denied. Check your Firestore rules.` : err.message;
      renderLogs();
    }
  );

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
  $("sidebarEmail").textContent = user.email || "Signed in";
  hideGate();
  if (!started) {
    started = true;
    listen("users", "users");
    listen("timelogs", "logs");
  }
});