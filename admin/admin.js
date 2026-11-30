import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, addDoc, doc, getDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "login.html";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const state = { rooms: [], reservations: [], repairs: [], bills: [], logs: [], users: [], floor: "all", due: "" };
const STATUS = { available: "Available", occupied: "Occupied", reserved: "Reserved", maintenance: "Under Maintenance" };

const toast = (msg, error = false) => {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast show" + (error ? " error" : "");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2800);
};

const run = async (fn, okMsg) => {
  try {
    await fn();
    if (okMsg) toast(okMsg);
  } catch (e) {
    console.error(e);
    toast("Something went wrong. Check your connection and permissions.", true);
  }
};

const fmtDate = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "");
const byNewest = (a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
const capacity = (r) => (r.bedType === "double" ? r.decks * 2 : 1);
const userName = (u) =>
  u.fullName ||
  [u.firstName, u.middleName, u.lastName].filter(Boolean).join(" ") ||
  u.name || u.displayName || u.email || u.id;

const statusLabel = (r) => {
  if (r.status === "occupied" && r.bedType === "double") return `Occupied ${r.occupants || 0}/${capacity(r)}`;
  return STATUS[r.status] || "Available";
};

const money = (n) => "PHP " + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const tenantLine = (r) =>
  r.tenants && r.tenants.length
    ? `<div class="room-tenants"><strong>${r.tenants.length > 1 ? "Tenants" : "Tenant"}:</strong> ${r.tenants.map((t) => esc(t.name)).join(", ")}</div>`
    : "";

const empty = (msg) => `<div class="empty-card"><h3>${msg}</h3></div>`;

const renderRooms = () => {
  const rooms = state.rooms
    .filter((r) => state.floor === "all" || String(r.floor) === state.floor)
    .sort((a, b) => a.floor - b.floor || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  $("roomGrid").innerHTML = rooms.length
    ? rooms.map((r) => {
        const double = r.bedType === "double";
        const buttons = Object.keys(STATUS).map((k) => `<button class="status-btn${r.status === k ? " on" : ""}" data-action="status" data-id="${r.id}" data-value="${k}" type="button">${STATUS[k]}</button>`).join("");
        const occ = double
          ? `<div class="occ-row"><span>Occupants</span><div class="stepper"><button class="step" data-action="occ" data-id="${r.id}" data-value="-1" type="button" aria-label="Remove occupant">&minus;</button><span>${r.occupants || 0}/${capacity(r)}</span><button class="step" data-action="occ" data-id="${r.id}" data-value="1" type="button" aria-label="Add occupant">+</button></div></div>`
          : "";
        return `<article class="room-card">
          <div class="room-top">
            <div><div class="room-name">${esc(r.name)}</div><div class="room-meta">${r.floor === 1 ? "1st" : "2nd"} floor &bull; ${double ? `Double deck &times; ${r.decks} (${capacity(r)} beds)` : "Single bed"}</div></div>
            <span class="badge ${r.status}">${statusLabel(r)}</span>
          </div>
          ${tenantLine(r)}
          <div class="status-row">${buttons}</div>
          ${occ}
          <div class="room-foot"><button class="btn danger sm" data-action="remove" data-id="${r.id}" type="button">Remove room</button></div>
        </article>`;
      }).join("")
    : `<div class="empty-card" style="grid-column:1/-1"><h3>No rooms yet</h3><p>Use the form above to add your first room.</p></div>`;
};

const renderReservations = () => {
  const list = state.reservations.filter((r) => r.status === "pending").sort(byNewest);
  $("countRes").hidden = !list.length;
  $("countRes").textContent = list.length;
  $("resList").innerHTML = list.length
    ? list.map((r) => `<div class="item">
        <div class="item-main"><div class="item-title">${esc(r.userName || "Tenant")} &rarr; ${esc(r.roomName || "Room")}</div>
        <div class="item-sub">${esc(r.note || "Reservation request")}</div><div class="item-time">${fmtDate(r.createdAt)}</div></div>
        <div class="item-actions"><button class="btn ok sm" data-action="res-confirm" data-id="${r.id}" type="button">Confirm</button><button class="btn danger sm" data-action="res-reject" data-id="${r.id}" type="button">Reject</button></div>
      </div>`).join("")
    : empty("No pending reservations");
};

const renderRepairs = () => {
  const pending = state.repairs.filter((r) => r.status === "pending").sort(byNewest);
  $("countRep").hidden = !pending.length;
  $("countRep").textContent = pending.length;
  $("repList").innerHTML = pending.length
    ? pending.map((r) => `<div class="item">
        <div class="item-main"><div class="item-title">${esc(r.title || r.issue || "Repair request")}</div>
        <div class="item-sub">${esc(r.userName || "Tenant")}${r.roomName ? " &bull; " + esc(r.roomName) : ""}</div>
        <div class="item-sub">${esc(r.description || "")}</div><div class="item-time">${fmtDate(r.createdAt)}</div></div>
        <div class="item-actions"><button class="icon-btn ok" data-action="rep-confirm" data-id="${r.id}" type="button" aria-label="Confirm request" title="Confirm"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></button><button class="icon-btn no" data-action="rep-reject" data-id="${r.id}" type="button" aria-label="Reject request" title="Reject"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>
      </div>`).join("")
    : empty("No pending repair requests");
};

const renderBills = () => {
  const list = [...state.bills].sort(byNewest);
  $("billList").innerHTML = list.length
    ? list.map((b) => {
        const paid = b.status === "paid";
        return `<div class="item">
          <div class="item-main"><div class="item-title">${esc(b.userName || "Tenant")} &bull; ${esc(b.type)} bill</div>
          <div class="item-sub">Due ${esc(b.dueDate)}${b.note ? " &bull; " + esc(b.note) : ""}</div>
          <div class="item-time">${paid ? "Paid " + fmtDate(b.paidAt) : "Sent " + fmtDate(b.createdAt)}</div></div>
          <div class="item-end"><span class="amount">${money(b.amount)}</span>
          ${paid ? `<span class="badge paid">Paid</span>` : `<div class="item-actions"><span class="badge unpaid">Unpaid</span><button class="btn ok sm" data-action="bill-paid" data-id="${b.id}" type="button">Paid</button></div>`}</div>
        </div>`;
      }).join("")
    : empty("No bills sent yet");
};

const ageOf = (u) => {
  if (!u.birthDate) return u.age ?? "";
  const b = new Date(u.birthDate + "T00:00:00");
  const t = new Date();
  let a = t.getFullYear() - b.getFullYear();
  if (t.getMonth() < b.getMonth() || (t.getMonth() === b.getMonth() && t.getDate() < b.getDate())) a--;
  return a;
};

const gl = { filter: "all", q: "", uid: "" };

const initials = (s) => String(s || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase() || "?";

const stayLabel = (from, to) => {
  const mins = Math.max(0, Math.round((to - from) / 60000));
  const h = Math.floor(mins / 60);
  return h ? `${h}h ${mins % 60}m` : `${mins}m`;
};

const timeOf = (ts) => (ts?.toDate ? ts.toDate().toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" }) : "-");
const dayOf = (ts) => (ts?.toDate ? ts.toDate().toLocaleDateString("en-PH", { dateStyle: "medium" }) : "-");

const resetGateLogPane = () => {
  gl.uid = "";
  $("glMain").hidden = false;
  $("glDetail").hidden = true;
};

const renderTenant = () => {
  if (!gl.uid) return;
  const u = state.users.find((x) => x.id === gl.uid);
  const name = u ? userName(u) : "Unknown tenant";
  const mine = state.logs.filter((l) => l.userId === gl.uid).sort((a, b) => (b.timeIn?.seconds || 0) - (a.timeIn?.seconds || 0));
  const inside = mine.length > 0 && !mine[0].timeOut;
  const done = mine.filter((l) => l.timeOut?.toDate && l.timeIn?.toDate);
  const avg = done.length ? done.reduce((sum, l) => sum + (l.timeOut.toDate() - l.timeIn.toDate()), 0) / done.length : 0;
  const lastOut = mine.filter((l) => l.timeOut).sort((a, b) => (b.timeOut.seconds || 0) - (a.timeOut.seconds || 0))[0];

  $("tmHead").innerHTML = `<span class="gl-avatar tm-avatar" aria-hidden="true">${esc(initials(name))}</span>
    <div class="tm-id"><div class="tm-name">${esc(name)}</div>
    <div class="gl-sub">Age ${esc(u ? ageOf(u) || "-" : "-")} &bull; ${esc(u?.mobile || "No contact number")}</div></div>
    <span class="badge ${inside ? "confirmed" : "rejected"}">${inside ? "Inside now" : "Out"}</span>`;

  const stats = [
    ["Status", inside ? "Inside" : "Out"],
    ["Total visits", mine.length],
    ["Last time in", fmtDate(mine[0]?.timeIn) || "-"],
    ["Last time out", lastOut ? fmtDate(lastOut.timeOut) : "-"],
    ["Average stay", done.length ? stayLabel(0, avg) : "-"]
  ];
  $("tmStats").innerHTML = stats.map(([label, value]) => `<div class="tm-stat"><span>${label}</span><strong>${esc(value)}</strong></div>`).join("");

  $("tmList").innerHTML = mine.length
    ? `<div class="gl-row gl-headrow" aria-hidden="true"><span>Date</span><span>Time in</span><span>Time out</span><span>Stayed</span><span>Status</span></div>` +
      mine.slice(0, 300).map((l) => {
        const tin = l.timeIn?.toDate ? l.timeIn.toDate() : null;
        const tout = l.timeOut?.toDate ? l.timeOut.toDate() : null;
        const out = !!l.timeOut;
        const outText = !out ? "Still inside" : tin && tin.toDateString() === tout?.toDateString() ? timeOf(l.timeOut) : `${dayOf(l.timeOut)}, ${timeOf(l.timeOut)}`;
        return `<div class="gl-row">
          <div class="gl-cell gl-date" data-label="Date">${dayOf(l.timeIn)}</div>
          <div class="gl-cell" data-label="Time in">${timeOf(l.timeIn)}</div>
          <div class="gl-cell" data-label="Time out">${outText}</div>
          <div class="gl-cell" data-label="Stayed">${out && tin && tout ? stayLabel(tin, tout) : "-"}</div>
          <span class="badge ${out ? "rejected" : "confirmed"}">${out ? "Out" : "Inside"}</span>
        </div>`;
      }).join("")
    : empty("No time in or out records for this tenant");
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
  resetGateLogPane();
  $("pageTitle").textContent = "Gate Log";
  renderGateLog();
};

const renderGateLog = () => {
  renderTenant();
  const people = new Map(state.users.map((u) => [u.id, u]));
  const nameOf = (l) => (people.has(l.userId) ? userName(people.get(l.userId)) : "Unknown tenant");
  const logs = [...state.logs].sort((a, b) => (b.timeIn?.seconds || 0) - (a.timeIn?.seconds || 0));
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const isToday = (l) => l.timeIn?.toDate && l.timeIn.toDate() >= midnight;
  const inside = logs.filter((l) => !l.timeOut).length;
  const today = logs.filter(isToday).length;

  $("glInside").textContent = `${inside} inside now`;
  $("glToday").textContent = `${today} timed in today`;
  $("countInside").hidden = !inside;
  $("countInside").textContent = inside;

  const q = gl.q.trim().toLowerCase();
  const rows = logs.filter((l) => {
    if (gl.filter === "inside" && l.timeOut) return false;
    if (gl.filter === "out" && !l.timeOut) return false;
    if (gl.filter === "today" && !isToday(l)) return false;
    return !q || nameOf(l).toLowerCase().includes(q);
  });

  if (!rows.length) {
    $("glList").innerHTML = empty(logs.length ? "No matching records" : "No gate activity yet");
    return;
  }

  $("glList").innerHTML =
    `<div class="gl-row gl-headrow" aria-hidden="true"><span>Tenant</span><span>Time in</span><span>Time out</span><span>Stayed</span><span>Status</span></div>` +
    rows.slice(0, 300).map((l) => {
      const u = people.get(l.userId);
      const out = !!l.timeOut;
      const stay = out && l.timeIn?.toDate ? stayLabel(l.timeIn.toDate(), l.timeOut.toDate()) : "-";
      return `<div class="gl-row" data-uid="${esc(l.userId)}" role="button" tabindex="0" title="Open time monitoring">
        <div class="gl-who"><span class="gl-avatar" aria-hidden="true">${esc(initials(nameOf(l)))}</span>
          <div class="gl-id"><div class="gl-name">${esc(nameOf(l))}</div><div class="gl-sub">${esc(u?.mobile || "No contact number")}</div></div></div>
        <div class="gl-cell" data-label="Time in">${fmtDate(l.timeIn) || "-"}</div>
        <div class="gl-cell" data-label="Time out">${out ? fmtDate(l.timeOut) : "Still inside"}</div>
        <div class="gl-cell" data-label="Stayed">${stay}</div>
        <span class="badge ${out ? "rejected" : "confirmed"}">${out ? "Out" : "Inside"}</span>
      </div>`;
    }).join("");
};

const renderUsers = () => {
  const keep = $("billUser").value;
  $("billUser").innerHTML = `<option value="">Select a tenant</option>` + state.users
    .filter((u) => u.role !== "admin")
    .sort((a, b) => userName(a).localeCompare(userName(b)))
    .map((u) => `<option value="${esc(u.id)}">${esc(userName(u))}</option>`).join("");
  $("billUser").value = keep;
};

const releaseRoom = (roomId, uids) =>
  Promise.all(
    state.reservations
      .filter((r) => r.roomId === roomId && r.status === "confirmed" && (!uids || uids.includes(r.userId)))
      .map((r) => updateDoc(doc(db, "reservations", r.id), { status: "ended", endedAt: serverTimestamp() }))
  );

const setStatus = async (room, status) => {
  const data = { status };
  if (status === "occupied") data.occupants = room.occupants > 0 ? room.occupants : 1;
  if (status === "available") {
    data.occupants = 0;
    data.tenants = [];
  }
  await updateDoc(doc(db, "rooms", room.id), data);
  if (status === "available") await releaseRoom(room.id);
};

const setOccupants = async (room, delta) => {
  const n = Math.max(0, Math.min(capacity(room), (room.occupants || 0) + delta));
  const tenants = room.tenants || [];
  const data = { occupants: n, status: n > 0 ? "occupied" : "available" };
  const removed = tenants.slice(n);
  if (removed.length) data.tenants = tenants.slice(0, n);
  await updateDoc(doc(db, "rooms", room.id), data);
  if (removed.length) await releaseRoom(room.id, removed.map((t) => t.uid));
  if (n === 0) await releaseRoom(room.id);
};

const askConfirm = ({ title, text, label, tone }) =>
  new Promise((resolve) => {
    const modal = $("confirmModal");
    const yes = $("confirmYes");
    $("confirmTitle").textContent = title;
    $("confirmText").textContent = text;
    yes.textContent = label;
    yes.className = `btn ${tone}`;
    modal.hidden = false;
    $("confirmNo").focus();
    const finish = (result) => {
      modal.hidden = true;
      modal.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const onClick = (e) => {
      if (e.target === modal || e.target.id === "confirmNo") finish(false);
      if (e.target === yes) finish(true);
    };
    const onKey = (e) => e.key === "Escape" && finish(false);
    modal.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
  });

const decide = (col, id, status) => updateDoc(doc(db, col, id), { status, decidedAt: serverTimestamp() });

const handleAction = (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const { action, id, value } = btn.dataset;
  const room = state.rooms.find((r) => r.id === id);
  if (action === "status" && room) run(() => setStatus(room, value));
  if (action === "occ" && room) run(() => setOccupants(room, Number(value)));
  if (action === "remove" && room && confirm(`Remove ${room.name}? This cannot be undone.`)) run(() => deleteDoc(doc(db, "rooms", id)), "Room removed");
  if (action === "res-confirm") {
    const res = state.reservations.find((r) => r.id === id);
    const target = state.rooms.find((r) => r.id === res?.roomId);
    if (!target) return toast("That room no longer exists.", true);
    const current = target.tenants || [];
    const already = current.some((t) => t.uid === res.userId);
    if (!already && (target.occupants || 0) >= capacity(target)) return toast("This room is already full.", true);
    const person = { uid: res.userId, name: res.userName || "Tenant" };
    const tenants = target.bedType === "double" ? [...current.filter((t) => t.uid !== res.userId), person] : [person];
    const occupants = target.bedType === "double" ? (already ? target.occupants || tenants.length : Math.min(capacity(target), (target.occupants || 0) + 1)) : 1;
    run(async () => {
      await decide("reservations", id, "confirmed");
      await updateDoc(doc(db, "rooms", target.id), { status: "occupied", occupants, tenants });
    }, "Reservation confirmed");
  }
  if (action === "res-reject") run(() => decide("reservations", id, "rejected"), "Reservation rejected");
  if (action === "bill-paid") {
    const bill = state.bills.find((b) => b.id === id);
    askConfirm({
      title: "Mark this bill as paid?",
      text: `${bill?.type || "Bill"} bill of ${money(bill?.amount)} from ${bill?.userName || "tenant"}. The tenant will see it as Paid.`,
      label: "Yes, mark as paid",
      tone: "ok"
    }).then((ok) => ok && run(() => updateDoc(doc(db, "bills", id), { status: "paid", paidAt: serverTimestamp() }), "Bill marked as paid"));
  }
  if (action === "rep-confirm" || action === "rep-reject") {
    const req = state.repairs.find((r) => r.id === id);
    const yes = action === "rep-confirm";
    askConfirm({
      title: yes ? "Confirm this repair request?" : "Reject this repair request?",
      text: `${req?.title || "Repair request"} from ${req?.userName || "tenant"}.`,
      label: yes ? "Yes, confirm" : "Yes, reject",
      tone: yes ? "ok" : "danger"
    }).then((ok) => ok && run(() => decide("repairs", id, yes ? "confirmed" : "rejected"), yes ? "Request confirmed" : "Request rejected"));
  }
};

const showView = (target, title) => {
  resetGateLogPane();
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === target));
  document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.target === target));
  $("pageTitle").textContent = title;
  closeMenu();
};

const closeMenu = () => {
  $("sidebar").classList.remove("open");
  $("overlay").classList.remove("show");
};

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

const initDueCalendar = () => {
  const btn = $("dueBtn");
  const cal = $("dueCal");
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const minY = now.getFullYear() - 1;
  const maxY = now.getFullYear() + 5;
  let view = { y: now.getFullYear(), m: now.getMonth() };
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

  const close = () => {
    cal.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };

  const render = () => {
    const { y, m } = view;
    const first = new Date(y, m, 1).getDay();
    const days = new Date(y, m + 1, 0).getDate();
    const years = [];
    for (let i = minY; i <= maxY; i++) years.push(i);
    let cells = DOW.map((d) => `<span class="cal-dow">${d}</span>`).join("") + "<span></span>".repeat(first);
    for (let d = 1; d <= days; d++) {
      const value = iso(y, m, d);
      const cls = "cal-day" + (value === state.due ? " sel" : "") + (value === iso(now.getFullYear(), now.getMonth(), now.getDate()) ? " today" : "");
      cells += `<button class="${cls}" data-day="${d}" type="button">${d}</button>`;
    }
    cal.innerHTML = `<div class="cal-head">
      <button class="cal-nav" data-nav="-1" type="button" aria-label="Previous month"${y === minY && m === 0 ? " disabled" : ""}>&lsaquo;</button>
      <select id="dueMonth" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i}"${i === m ? " selected" : ""}>${n}</option>`).join("")}</select>
      <select id="dueYear" aria-label="Year">${years.map((n) => `<option${n === y ? " selected" : ""}>${n}</option>`).join("")}</select>
      <button class="cal-nav" data-nav="1" type="button" aria-label="Next month"${y === maxY && m === 11 ? " disabled" : ""}>&rsaquo;</button>
    </div><div class="cal-grid">${cells}</div>`;
  };

  btn.addEventListener("click", () => {
    const open = cal.hidden;
    if (open) {
      if (state.due) {
        const [y, m] = state.due.split("-").map(Number);
        view = { y, m: m - 1 };
      }
      render();
    }
    cal.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  });

  cal.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    const day = e.target.closest("[data-day]");
    if (nav) {
      view.m += Number(nav.dataset.nav);
      if (view.m < 0) { view.m = 11; view.y--; }
      if (view.m > 11) { view.m = 0; view.y++; }
      render();
    }
    if (day) {
      state.due = iso(view.y, view.m, Number(day.dataset.day));
      btn.textContent = `${MONTHS[view.m]} ${day.dataset.day}, ${view.y}`;
      btn.classList.add("filled");
      close();
      btn.focus();
    }
  });

  cal.addEventListener("change", (e) => {
    if (e.target.id === "dueMonth") view.m = Number(e.target.value);
    if (e.target.id === "dueYear") view.y = Number(e.target.value);
    render();
  });

  document.addEventListener("click", (e) => {
    if (!cal.hidden && !e.target.closest(".cal-field")) close();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !cal.hidden) {
      close();
      btn.focus();
    }
  });

  return () => {
    state.due = "";
    btn.textContent = "Select due date";
    btn.classList.remove("filled");
    close();
  };
};

const bindUi = () => {
  const resetDue = initDueCalendar();
  document.querySelectorAll(".nav-btn[data-target]").forEach((b) => b.addEventListener("click", () => showView(b.dataset.target, b.dataset.title)));
  $("menuToggle").addEventListener("click", () => {
    $("sidebar").classList.add("open");
    $("overlay").classList.add("show");
  });
  $("overlay").addEventListener("click", closeMenu);
  $("logoutBtn").addEventListener("click", () => signOut(auth).then(() => (location.href = LOGIN_PAGE)));
  document.addEventListener("click", handleAction);

  $("glFilter").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    gl.filter = chip.dataset.filter;
    document.querySelectorAll("#glFilter .chip").forEach((c) => c.classList.toggle("active", c === chip));
    renderGateLog();
  });
  $("glSearch").addEventListener("input", (e) => {
    gl.q = e.target.value;
    renderGateLog();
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

  $("roomBed").addEventListener("change", (e) => ($("deckField").hidden = e.target.value !== "double"));

  $("floorFilter").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    state.floor = chip.dataset.floor;
    document.querySelectorAll("#floorFilter .chip").forEach((c) => c.classList.toggle("active", c === chip));
    renderRooms();
  });

  $("roomForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = $("roomName").value.trim();
    const floor = Number($("roomFloor").value);
    const bedType = $("roomBed").value;
    const decks = bedType === "double" ? Math.max(1, Math.min(10, parseInt($("roomDecks").value, 10) || 1)) : 0;
    if (!name) return;
    if (state.rooms.some((r) => String(r.name).toLowerCase() === name.toLowerCase())) return toast("A room with that name already exists.", true);
    run(async () => {
      await addDoc(collection(db, "rooms"), { name, floor, bedType, decks, status: "available", occupants: 0, createdAt: serverTimestamp() });
      $("roomForm").reset();
      $("deckField").hidden = true;
    }, "Room added");
  });

  $("billForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const uid = $("billUser").value;
    const user = state.users.find((u) => u.id === uid);
    if (!user) return toast("Select a tenant first.", true);
    if (!state.due) return toast("Choose a due date.", true);
    const dueLabel = $("dueBtn").textContent;
    const bill = {
      userId: uid,
      userName: userName(user),
      type: $("billType").value,
      amount: Number($("billAmount").value),
      dueDate: state.due,
      note: $("billNote").value.trim(),
      status: "unpaid",
      createdAt: serverTimestamp()
    };
    run(async () => {
      const ref = await addDoc(collection(db, "bills"), bill);
      await addDoc(collection(db, "notifications"), {
        userId: uid,
        type: "bill",
        billId: ref.id,
        title: `New ${bill.type} bill`,
        message: `Amount due: PHP ${bill.amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })}. Due on ${dueLabel}.${bill.note ? " " + bill.note : ""}`,
        read: false,
        createdAt: serverTimestamp()
      });
      $("billForm").reset();
      resetDue();
    }, `Bill sent to ${bill.userName}`);
  });
};

const listen = (col, key, render) =>
  onSnapshot(collection(db, col), (snap) => {
    state[key] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    render();
  }, (err) => {
    console.error(err);
    toast(`Could not load ${col}.`, true);
  });

const start = () => {
  listen("rooms", "rooms", renderRooms);
  listen("reservations", "reservations", renderReservations);
  listen("repairs", "repairs", renderRepairs);
  listen("bills", "bills", renderBills);
  listen("timelogs", "logs", renderGateLog);
  listen("users", "users", () => {
    renderUsers();
    renderGateLog();
  });
};

bindUi();

const openFromHash = () => {
  const btn = [...document.querySelectorAll(".nav-btn[data-target]")].find((b) => b.dataset.target === location.hash.slice(1));
  if (btn) showView(btn.dataset.target, btn.dataset.title);
};

openFromHash();
window.addEventListener("hashchange", openFromHash);

onAuthStateChanged(auth, async (user) => {
  if (!user) return (location.href = LOGIN_PAGE);
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().role !== "admin") return (location.href = LOGIN_PAGE);
    start();
  } catch (e) {
    console.error(e);
    location.href = LOGIN_PAGE;
  }
});