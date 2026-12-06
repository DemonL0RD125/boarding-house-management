import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, setDoc, addDoc, updateDoc, deleteDoc,
  onSnapshot, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { triageRepair, draftBillMessage, draftAnnouncement, explainAiError, CATEGORY_LABELS } from "./admin-ai.js";

const LOGIN_PAGE = "login.html";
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
  document.title = `${title} | Admin | Boarding House Utility & Rent Billing System`;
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
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  $$(".modal:not([hidden])").forEach(closeModal);
  closeSidebar();
  closeProfileMenu();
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

const state = { rooms: [], reservations: [], repairs: [], users: [], bills: [], payments: [], logs: [], proofs: [], announcements: [], settings: [], readings: [] };
let floorFilter = "all";
let adminEmail = "";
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
const statusOf = (r) => (STATUS[r.status] ? r.status : "available");
function makeLabel(status, occupants, capacity) {
  if (status === "occupied") return capacity > 1 ? `Occupied ${occupants}/${capacity}` : "Occupied";
  return STATUS[status].badge;
}

const emptyRow = (title, text, icon = ICON.inbox) =>
  `<div class="empty-row"><div class="empty-icon">${icon}</div><h4>${esc(title)}</h4><p>${esc(text)}</p></div>`;
const statCard = (label, value, dot = "") =>
  `<div class="stat-card"><div class="stat-label">${dot ? `<span class="dot ${dot}"></span>` : ""}${esc(label)}</div><div class="stat-value">${esc(value)}</div></div>`;

function roomCard(r) {
  const st = statusOf(r);
  const cap = Number(r.capacity) || 1;
  const occ = Math.min(Number(r.occupants) || 0, cap);
  const decks = Number(r.deckCount) || 0;
  const isDouble = r.bedType === "double";
  const bedText = isDouble ? `${decks} double deck${decks === 1 ? "" : "s"}` : "Single bed";
  const id = esc(r.id);

  const people = tenantsOf(r);
  const tenantLine = `<div class="room-tenant-line">${ICON.people}<span class="rtl-name">${
    people.length ? esc(people.map((t) => t.name).join(", ")) : "No tenant yet"
  }</span><span class="rtl-open">View</span></div>`;

  const reservedNote =
    st === "reserved" && r.reservedFor
      ? `<p class="room-note">Reserved for <strong>${esc(r.reservedFor)}</strong></p>`
      : "";

  const occupancy =
    st === "occupied" && cap > 1
      ? `<div class="occupancy"><span>Occupants</span>
           <div class="stepper small">
             <button type="button" data-action="occ-dec" data-id="${id}" aria-label="One less person">−</button>
             <span class="stepper-val">${occ}/${cap}</span>
             <button type="button" data-action="occ-inc" data-id="${id}" aria-label="One more person">+</button>
           </div></div>`
      : "";

  const statusButtons = Object.keys(STATUS)
    .map(
      (k) =>
        `<button type="button" class="status-btn ${k}${k === st ? " active" : ""}" data-action="set-status" data-id="${id}" data-status="${k}">${STATUS[k].btn}</button>`
    )
    .join("");

  return `
    <article class="room-card clickable" data-room="${id}" tabindex="0" title="Click to see the tenant">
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
      ${reservedNote}
      ${occupancy}
      <div class="status-group" role="group" aria-label="Set room status">${statusButtons}</div>
      <button type="button" class="remove-btn" data-action="remove-room" data-id="${id}">${ICON.trash}Remove room</button>
    </article>`;
}

function tenantsOf(r) {
  if (Array.isArray(r.tenants) && r.tenants.length) {
    return r.tenants
      .filter((t) => t && (t.uid || t.name))
      .map((t) => ({ uid: t.uid || null, name: t.name || "Tenant" }));
  }
  if (r.reservedFor || r.reservedUserId) return [{ uid: r.reservedUserId || null, name: r.reservedFor || "Tenant" }];
  return [];
}
const tenantKey = (t) => t.uid || t.name;

function planRemoval(r, key) {
  const all = tenantsOf(r);
  const left = all.filter((t) => tenantKey(t) !== key);
  const st = statusOf(r);
  const cap = Number(r.capacity) || 1;
  let status = st;
  let occ = Number(r.occupants) || 0;
  if (st === "occupied") {
    occ = Math.max(0, occ - 1);
    if (occ === 0) status = "available";
  } else if (st === "reserved") {
    occ = 0;
    if (!left.length) status = "available";
  }
  if (status === "available") occ = 0;
  return { left, status, occ, cap };
}

let tenantRoomId = "";

function renderTenantModal() {
  const modal = $("#tenantModal");
  if (modal.hidden) return;
  const r = state.rooms.find((x) => x.id === tenantRoomId);
  if (!r) return closeModal(modal);
  const st = statusOf(r);
  const cap = Number(r.capacity) || 1;
  const occ = Math.min(Number(r.occupants) || 0, cap);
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
            <div class="tenant-info"><div class="tenant-name">${esc(t.name)}</div>${sub ? `<div class="tenant-sub">${esc(sub)}</div>` : ""}</div>
            <button class="btn btn-reject btn-sm" type="button" data-action="remove-tenant" data-id="${esc(r.id)}" data-key="${esc(tenantKey(t))}">Remove</button>
          </div>`;
        })
        .join("")}</div>`
    : `<p class="tenant-empty">${
        st === "maintenance" ? "This room is under maintenance." : st === "available" ? "Nobody is staying in this room." : "No tenant is recorded for this room."
      }</p>`;
}

function openTenantModal(id) {
  tenantRoomId = id;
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
  const first = plan.status === "reserved" ? plan.left[0] : null;
  await updateDoc(doc(db, "rooms", roomId), {
    tenants: plan.left.map((t) => ({ uid: t.uid || null, name: t.name })),
    status: plan.status,
    occupants: plan.occ,
    statusLabel: makeLabel(plan.status, plan.occ, plan.cap),
    reservedFor: first ? first.name : null,
    reservedUserId: first ? first.uid || null : null,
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
  const sorted = [...state.rooms].sort(
    (a, b) => (a.floor - b.floor) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true })
  );
  const list = sorted.filter((r) => floorFilter === "all" || String(r.floor) === floorFilter);

  $("#roomGrid").innerHTML = list.length
    ? list.map(roomCard).join("")
    : state.rooms.length
      ? emptyRow("No rooms on this floor", "Pick another floor or add a new room.", ICON.room)
      : emptyRow("No rooms yet", 'Click "Add Room" to create your first room.', ICON.room);

  $("#roomList").innerHTML = sorted.map((r) => `<option value="${esc(r.name)}"></option>`).join("");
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
  const cap = Number(r.capacity) || 1;
  const occ = status === "occupied" ? Math.max(1, Number(r.occupants) || 0) : 0;
  const keepTenants = status === "occupied" || status === "reserved";
  await updateDoc(doc(db, "rooms", id), {
    status,
    occupants: occ,
    statusLabel: makeLabel(status, occ, cap),
    reservedFor: null,
    reservedUserId: null,
    ...(keepTenants ? {} : { tenants: [] }),
    updatedAt: serverTimestamp(),
  });
  toast(`${r.name} marked as ${STATUS[status].badge.toLowerCase()}.`, "success");
}

async function changeOccupants(id, delta) {
  const r = state.rooms.find((x) => x.id === id);
  if (!r || statusOf(r) !== "occupied") return;
  const cap = Number(r.capacity) || 1;
  const current = Number(r.occupants) || 0;
  const next = Math.min(cap, Math.max(0, current + delta));
  if (next === current) return;
  if (next === 0) return setStatus(id, "available");
  await updateDoc(doc(db, "rooms", id), {
    occupants: next,
    statusLabel: makeLabel("occupied", next, cap),
    updatedAt: serverTimestamp(),
  });
}

async function removeRoom(id) {
  const r = state.rooms.find((x) => x.id === id);
  if (!r) return;
  const st = statusOf(r);
  const warn = st === "occupied" || st === "reserved" ? ` It is currently ${st}.` : "";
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

  const capacity = bedType === "double" ? deckCount * 2 : 1;
  const btn = $("#roomSubmit");
  btn.disabled = true;
  try {
    await addDoc(collection(db, "rooms"), {
      name, floor, bedType, deckCount, capacity, rent,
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
    ? makeLabel(statusOf(room), Number(room.occupants) || 0, Number(room.capacity) || 1)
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
    if (statusOf(room) !== "available")
      return toast(`${room.name} is not available right now. Only available rooms can be reserved.`, "error");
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
  const batch = writeBatch(db);
  batch.update(doc(db, "reservations", id), { status: decision, handledAt: serverTimestamp(), handledBy: adminEmail });
  if (decision === "confirmed") {
    batch.update(doc(db, "rooms", room.id), {
      status: "reserved",
      occupants: 0,
      statusLabel: "Reserved",
      reservedFor: rv.userName || rv.userEmail || "Tenant",
      reservedUserId: rv.userId || null,
      tenants: [{ uid: rv.userId || null, name: rv.userName || rv.userEmail || "Tenant" }],
      updatedAt: serverTimestamp(),
    });
  }
  queueNotification(
    batch, rv.userId,
    decision === "confirmed" ? "Reservation confirmed" : "Reservation rejected",
    decision === "confirmed"
      ? `Your reservation for ${roomName} has been confirmed.`
      : `Your reservation request for ${roomName} was not approved.`,
    "reservation", { reservationId: id }
  );
  await batch.commit();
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

function repairItem(r, handled) {
  const who = r.userName || r.userEmail || "Unknown user";
  const title = r.title || r.issue || r.category || "Repair request";
  const desc = r.description || r.details || "";
  const id = esc(r.id);
  const status = handled ? String(r.status) : "";
  return `
    <div class="req-item">
      <div class="avatar-initial">${esc(initials(who))}</div>
      <div class="req-main">
        <div class="req-title">
          <strong>${esc(title)}</strong>
          ${handled ? `<span class="badge ${esc(status)}">${esc(cap1(status))}</span>` : ""}
        </div>
        <span class="req-sub">${esc(who)}${r.roomName ? ` · ${esc(r.roomName)}` : ""} · ${esc(fmtDate(r.createdAt))}</span>
        ${aiBlock(r, !handled && triageBusy.has(r.id))}
        ${desc && !r.aiSummary ? `<p class="req-desc">${esc(desc)}</p>` : ""}
        ${handled && r.handledAt ? `<span class="req-meta">${esc(cap1(status))} on ${esc(fmtDate(r.handledAt))}</span>` : ""}
      </div>
      ${handled ? "" : `
      <div class="req-actions">
        <button class="btn btn-success btn-sm" type="button" data-action="confirm-repair" data-id="${id}">Confirm</button>
        <button class="btn btn-reject btn-sm" type="button" data-action="reject-repair" data-id="${id}">Reject</button>
      </div>`}
    </div>`;
}

function renderRepairs() {
  const rank = (r) => PRIORITY_RANK[r.aiPriority] ?? 1.5;
  const pending = state.repairs
    .filter(isPending)
    .sort((a, b) => rank(a) - rank(b) || toMs(a.createdAt) - toMs(b.createdAt));
  const handled = state.repairs
    .filter((r) => !isPending(r))
    .sort((a, b) => toMs(b.handledAt || b.createdAt) - toMs(a.handledAt || a.createdAt));

  $("#repairCount").textContent = pending.length;
  $("#historyCount").textContent = handled.length;
  $("#repairList").innerHTML = pending.length
    ? pending.map((r) => repairItem(r, false)).join("")
    : emptyRow("No pending requests", "New repair requests from tenants will appear here.", ICON.inbox);
  $("#historyList").innerHTML = handled.length
    ? handled.map((r) => repairItem(r, true)).join("")
    : emptyRow("No history yet", "Requests you confirm or reject will be saved here.");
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

function renderUserSelect() {
  const sel = $("#billUser");
  const prev = sel.value;
  const tenants = state.users
    .filter((u) => u.role !== "admin")
    .sort((a, b) => String(displayName(a)).localeCompare(String(displayName(b))));
  sel.innerHTML =
    `<option value="">${tenants.length ? "Select a tenant…" : "No tenants found"}</option>` +
    tenants
      .map((u) => {
        const name = displayName(u);
        const extra = u.email && name !== u.email ? ` — ${u.email}` : "";
        return `<option value="${esc(u.uid || u.id)}">${esc(name + extra)}</option>`;
      })
      .join("");
  if (prev) sel.value = prev;
}

const amt = (id) => {
  const v = parseFloat($(`#${id}`).value);
  return Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
};
const billTotal = () => amt("billRent") + amt("billWater") + amt("billElectric") + amt("billOther");
function updateTotal() { $("#billTotal").textContent = peso(billTotal()); }
["billRent", "billWater", "billElectric", "billOther"].forEach((id) => $(`#${id}`).addEventListener("input", updateTotal));

$("#billForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const uid = $("#billUser").value;
  const tenant = state.users.find((u) => (u.uid || u.id) === uid);
  if (!tenant) return toast("Please select a tenant.", "error");

  const rent = amt("billRent"), water = amt("billWater"), electricity = amt("billElectric"), other = amt("billOther");
  const total = Math.round((rent + water + electricity + other) * 100) / 100;
  if (total <= 0) return toast("Enter at least one amount.", "error");
  const dueDate = $("#billDue").value;
  if (!dueDate) return toast("Please choose a due date.", "error");

  const btn = $("#billSubmit");
  btn.disabled = true;
  try {
    const customMessage = $("#billMessage").value.trim();
    const batch = writeBatch(db);
    const billRef = doc(collection(db, "bills"));
    batch.set(billRef, {
      userId: uid,
      userName: displayName(tenant),
      userEmail: tenant.email || "",
      roomName: $("#billRoom").value.trim(),
      rent, water, electricity, other, total,
      dueDate,
      note: $("#billNote").value.trim(),
      message: customMessage,
      status: "unpaid",
      createdAt: serverTimestamp(),
      sentBy: adminEmail,
    });
    queueNotification(
      batch, uid, "New bill",
      customMessage || `Your bill of ${peso(total)} is due on ${fmtDay(dueDate)}.`,
      "bill", { billId: billRef.id }
    );
    await batch.commit();
    toast(`Bill sent to ${displayName(tenant)}.`, "success");
    $("#billForm").reset();
    updateTotal();
  } catch (err) {
    fail(err);
  } finally {
    btn.disabled = false;
  }
});

$("#billDraft").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const uid = $("#billUser").value;
  const tenant = state.users.find((u) => (u.uid || u.id) === uid);
  if (!tenant) return toast("Select a tenant first.", "error");
  const total = Math.round(billTotal() * 100) / 100;
  if (total <= 0) return toast("Enter the amounts first.", "error");
  const dueDate = $("#billDue").value;
  if (!dueDate) return toast("Choose a due date first.", "error");

  const rawName = String(displayName(tenant));
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Drafting…";
  try {
    const text = await draftBillMessage({
      firstName: rawName.includes("@") ? "" : rawName.trim().split(/\s+/)[0],
      roomName: $("#billRoom").value.trim(),
      items: { rent: amt("billRent"), water: amt("billWater"), electricity: amt("billElectric"), other: amt("billOther") },
      total,
      dueDate: fmtDay(dueDate),
      note: $("#billNote").value.trim(),
      language: $("#billLang").value,
    });
    $("#billMessage").value = text;
    toast("Draft ready. Review and edit it before sending.", "success");
  } catch (err) {
    console.error(err);
    toast(explainAiError(err), "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
});

function billItem(b) {
  const paid = b.status === "paid";
  const parts = [
    ["Rent", b.rent], ["Water", b.water], ["Electricity", b.electricity], ["Other", b.other],
  ].filter(([, v]) => Number(v) > 0).map(([k, v]) => `${k} ${peso(v)}`).join(" · ");
  return `
    <div class="req-item bill-item">
      <div class="avatar-initial">${esc(initials(b.userName || b.userEmail))}</div>
      <div class="req-main">
        <div class="req-title">
          <strong>${esc(b.userName || b.userEmail || "Unknown user")}</strong>
          <span class="badge ${paid ? "paid" : "unpaid"}">${paid ? "Paid" : "Unpaid"}</span>
        </div>
        <span class="req-sub">${b.roomName ? `${esc(b.roomName)} · ` : ""}Due ${esc(b.dueDate ? fmtDay(b.dueDate) : "—")}</span>
        ${parts ? `<span class="req-meta">${esc(parts)}</span>` : ""}
        ${b.note ? `<p class="req-desc">${esc(b.note)}</p>` : ""}
        <span class="req-meta">Sent ${esc(fmtDate(b.createdAt))}</span>
      </div>
      <div class="req-actions">
        <span class="bill-amount">${esc(peso(b.total))}</span>
        ${paid ? "" : `<button class="btn btn-success btn-sm" type="button" data-action="mark-paid" data-id="${esc(b.id)}">Mark as paid</button>`}
      </div>
    </div>`;
}

function renderBills() {
  const list = [...state.bills].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  $("#billCount").textContent = list.length;
  $("#billList").innerHTML = list.length
    ? list.map(billItem).join("")
    : emptyRow("No bills sent yet", "Bills you send will be listed here.");
}

async function markPaid(id) {
  const b = state.bills.find((x) => x.id === id);
  if (!b || b.status === "paid") return;
  const ok = await confirmDialog({
    title: "Mark as paid?",
    text: `Record a cash payment of ${peso(b.total)} from ${b.userName || "this tenant"}?`,
    okLabel: "Mark as paid",
  });
  if (!ok) return;
  const batch = writeBatch(db);
  batch.update(doc(db, "bills", id), { status: "paid", paidAt: serverTimestamp() });
  batch.set(doc(collection(db, "payments")), {
    billId: id,
    userId: b.userId || null,
    userName: b.userName || "",
    amount: Number(b.total) || 0,
    method: "Cash",
    description: b.dueDate ? `Bill due ${fmtDay(b.dueDate)}` : "Bill payment",
    paidAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    recordedBy: adminEmail,
  });
  queueNotification(batch, b.userId, "Payment received", `We received your payment of ${peso(b.total)}. Thank you!`, "payment", { billId: id });
  await batch.commit();
  toast("Payment recorded.", "success");
}

function renderPayments() {
  const list = [...state.payments].sort((a, b) => toMs(b.paidAt || b.createdAt) - toMs(a.paidAt || a.createdAt));
  const total = list.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  $("#paymentStats").innerHTML = statCard("Total collected", peso(total)) + statCard("Payments", list.length);

  $("#paymentWrap").innerHTML = list.length
    ? `<div class="table-wrap"><table>
         <thead><tr><th>Tenant</th><th>Details</th><th>Method</th><th>Date</th><th>Amount</th></tr></thead>
         <tbody>${list
           .map(
             (p) => `<tr>
               <td class="strong">${esc(p.userName || p.userEmail || "—")}</td>
               <td>${esc(p.description || p.note || "Payment")}</td>
               <td>${esc(p.method || "—")}</td>
               <td>${esc(fmtDate(p.paidAt || p.createdAt))}</td>
               <td class="amount">${esc(peso(p.amount))}</td>
             </tr>`
           )
           .join("")}</tbody>
       </table></div>`
    : emptyRow("No payments yet", "Payments will be recorded here when bills are marked as paid.", ICON.card);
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
  if (Number.isNaN(h) || Number.isNaN(m)) return "";
  return new Date(2000, 0, 1, h, m).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
};

function proofItem(p, pending) {
  const bill = state.bills.find((b) => b.id === p.billId);
  const differs = bill && Math.abs(Number(bill.total) - Number(p.amount)) > 0.009;
  const status = p.status === "approved" ? "confirmed" : p.status || "pending";
  const label = p.status === "approved" ? "Approved" : p.status === "rejected" ? "Rejected" : "Pending";
  return `
    <div class="req-item">
      ${p.imageData ? `<img class="proof-thumb" src="${esc(p.imageData)}" alt="Proof" data-action="view-proof" data-id="${esc(p.id)}" />` : `<div class="avatar-initial">${esc(initials(p.userName))}</div>`}
      <div class="req-main">
        <div class="req-title">
          <strong>${esc(p.userName || "Unknown user")}</strong>
          <span class="badge ${status}">${label}</span>
          ${pending && differs ? `<span class="badge pending">Amount differs from bill</span>` : ""}
        </div>
        <span class="req-sub">${esc(p.method || "—")} · Ref ${esc(p.referenceNo || "—")}</span>
        <span class="req-meta">Paid ${esc(peso(p.amount))}${bill ? ` · Bill ${esc(peso(bill.total))}${bill.dueDate ? `, due ${esc(fmtDay(bill.dueDate))}` : ""}` : ""}</span>
        <span class="req-meta">Submitted ${esc(fmtDate(p.createdAt))}</span>
      </div>
      ${pending ? `<div class="req-actions">
        <button class="btn btn-success btn-sm" type="button" data-action="approve-proof" data-id="${esc(p.id)}">Approve</button>
        <button class="btn btn-reject btn-sm" type="button" data-action="reject-proof" data-id="${esc(p.id)}">Reject</button>
      </div>` : ""}
    </div>`;
}

function renderProofs() {
  const sorted = [...state.proofs].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  const pending = sorted.filter(isPending);
  const done = sorted.filter((p) => !isPending(p));
  $("#proofCount").textContent = pending.length;
  $("#proofDoneCount").textContent = done.length;
  const badge = $("#countProofs");
  badge.textContent = pending.length;
  badge.hidden = !pending.length;
  $("#proofList").innerHTML = pending.length
    ? pending.map((p) => proofItem(p, true)).join("")
    : emptyRow("Nothing to review", "New payment proofs from tenants will show up here.");
  $("#proofDoneList").innerHTML = done.length
    ? done.map((p) => proofItem(p, false)).join("")
    : emptyRow("No reviewed proofs yet", "Approved and rejected proofs are kept here.");
}

async function decideProof(id, decision) {
  const p = state.proofs.find((x) => x.id === id);
  if (!p || !isPending(p)) return;
  const bill = state.bills.find((b) => b.id === p.billId);
  const approve = decision === "approved";
  if (approve && bill?.status === "paid") {
    const proceed = await confirmDialog({
      title: "Bill already paid",
      text: "This bill is already marked as paid. Approve the proof anyway without recording another payment?",
      okLabel: "Approve",
    });
    if (!proceed) return;
  } else {
    const ok = await confirmDialog({
      title: approve ? "Approve this payment?" : "Reject this proof?",
      text: approve
        ? `Mark the bill as paid and record ${peso(p.amount)} from ${p.userName || "this tenant"}?`
        : "The tenant will be notified so they can send a new proof.",
      okLabel: approve ? "Approve" : "Reject",
      danger: !approve,
    });
    if (!ok) return;
  }
  const batch = writeBatch(db);
  batch.update(doc(db, "paymentProofs", id), { status: decision, handledAt: serverTimestamp(), handledBy: adminEmail });
  if (approve) {
    if (bill && bill.status !== "paid") {
      batch.update(doc(db, "bills", bill.id), { status: "paid", paidAt: serverTimestamp() });
      batch.set(doc(collection(db, "payments")), {
        billId: bill.id,
        userId: p.userId || bill.userId || null,
        userName: p.userName || bill.userName || "",
        amount: Number(p.amount) || Number(bill.total) || 0,
        method: p.method || "Online",
        description: bill.dueDate ? `Bill due ${fmtDay(bill.dueDate)}` : "Bill payment",
        referenceNo: p.referenceNo || "",
        paidAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        recordedBy: adminEmail,
      });
    }
    queueNotification(batch, p.userId, "Payment confirmed", `Your payment of ${peso(p.amount)} was confirmed. Thank you!`, "payment", { billId: p.billId });
  } else {
    queueNotification(batch, p.userId, "Payment proof rejected", "We couldn't confirm your payment proof. Please check the details and send a new one.", "payment", { billId: p.billId });
  }
  await batch.commit();
  toast(approve ? "Payment approved." : "Proof rejected.", "success");
}

function viewProof(id) {
  const p = state.proofs.find((x) => x.id === id);
  if (!p?.imageData) return;
  $("#imgModalPic").src = p.imageData;
  openModal($("#imgModal"));
}

function annItem(a) {
  return `
    <div class="req-item">
      <div class="avatar-initial">${esc(initials(a.title))}</div>
      <div class="req-main">
        <div class="req-title"><strong>${esc(a.title)}</strong></div>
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

$("#annDraft").addEventListener("click", async (e) => {
  const btn = e.currentTarget;
  const topic = $("#annTopic").value.trim();
  if (!topic) return toast("Enter the topic first.", "error");
  const date = $("#annDate").value;
  const original = btn.innerHTML;
  btn.disabled = true;
  btn.textContent = "Drafting…";
  try {
    const draft = await draftAnnouncement({
      topic,
      dateText: date ? fmtDay(date) : "",
      timeText: fmtTime($("#annTime").value),
      place: $("#annPlace").value.trim(),
      language: $("#annLang").value,
    });
    $("#annTitle").value = draft.title;
    $("#annMessage").value = draft.message;
    toast("Draft ready. Review and edit it before posting.", "success");
  } catch (err) {
    console.error(err);
    toast(explainAiError(err), "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = original;
  }
});

$("#annForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const title = $("#annTitle").value.trim();
  const message = $("#annMessage").value.trim();
  if (!title || !message) return toast("Add a title and a message first.", "error");
  const ok = await confirmDialog({
    title: "Post announcement?",
    text: "Every tenant will be able to read it on their Announcements page.",
    okLabel: "Post",
  });
  if (!ok) return;
  await run($("#annSubmit"), async () => {
    await addDoc(collection(db, "announcements"), { title, message, createdAt: serverTimestamp(), sentBy: adminEmail });
    $("#annForm").reset();
    toast("Announcement posted.", "success");
  });
});

const round2 = (n) => Math.round(n * 100) / 100;
const localMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const monthLabel = (m) => {
  const [y, mo] = String(m).split("-").map(Number);
  return y && mo ? new Date(y, mo - 1, 1).toLocaleDateString("en-PH", { month: "long", year: "numeric" }) : String(m);
};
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
const ratesOf = () => {
  const s = state.settings.find((x) => x.id === "rates") || {};
  return { electric: Number(s.electricityRate) || 0, water: Number(s.waterRate) || 0 };
};
const roomsSorted = () =>
  [...state.rooms].sort((a, b) => (a.floor - b.floor) || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
const billableTenants = (room) => tenantsOf(room).filter((t) => t.uid);
const lastReading = (roomId) =>
  state.readings
    .filter((r) => r.roomId === roomId)
    .sort((a, b) => String(b.month).localeCompare(String(a.month)) || toMs(b.createdAt) - toMs(a.createdAt))[0];

const BILL_LABELS = { rent: "Rent", water: "Water", electricity: "Electricity", other: "Other charges" };
function standardMessage(first, items, total, dueText) {
  const bullets = Object.entries(items)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `* ${BILL_LABELS[k]}: ${peso(v)}`);
  return [
    `Hi ${first || "there"},`, "", "Your new bill is ready.", "", ...bullets, "",
    `Total: ${peso(total)}`, `Due date: ${dueText}`, "", "Please pay by the due date. Thank you!",
  ].join("\n");
}

function renderRates() {
  const { electric, water } = ratesOf();
  const e = $("#rateElectric");
  const w = $("#rateWater");
  if (document.activeElement !== e) e.value = electric || "";
  if (document.activeElement !== w) w.value = water || "";
  renderCalc();
}

function renderRents() {
  $("#rentCount").textContent = state.rooms.length;
  const active = document.activeElement;
  if (active && active.tagName === "INPUT" && $("#rentList").contains(active)) return;
  const list = roomsSorted();
  $("#rentList").innerHTML = list.length
    ? list.map((r) => {
        const n = tenantsOf(r).length;
        return `<div class="rent-row">
          <div class="rent-name"><strong>${esc(r.name)}</strong><span>${esc(floorName(r.floor))} · ${n} tenant${n === 1 ? "" : "s"}</span></div>
          <input type="number" min="0" step="0.01" placeholder="0.00" value="${Number(r.rent) > 0 ? Number(r.rent) : ""}" data-rent-input="${esc(r.id)}" aria-label="Monthly rent for ${esc(r.name)}" />
          <button class="btn btn-ghost btn-sm" type="button" data-action="save-rent" data-id="${esc(r.id)}">Save</button>
        </div>`;
      }).join("")
    : emptyRow("No rooms yet", "Add a room first, then set its rent here.", ICON.room);
}

async function saveRent(id) {
  const r = state.rooms.find((x) => x.id === id);
  const input = $(`[data-rent-input="${CSS.escape(id)}"]`);
  if (!r || !input) return;
  const v = Number(input.value);
  if (input.value === "" || !Number.isFinite(v) || v < 0) return toast("Enter a valid rent amount.", "error");
  await updateDoc(doc(db, "rooms", id), { rent: round2(v), updatedAt: serverTimestamp() });
  toast(`${r.name} rent saved: ${peso(v)}.`, "success");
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
    `<option value="">${list.length ? "Select a room…" : "No rooms yet"}</option>` +
    list.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join("");
  if (prev && list.some((r) => r.id === prev)) sel.value = prev;
}

function calcReading() {
  const room = state.rooms.find((r) => r.id === $("#mrRoom").value);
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
  if (!room) problem = "Choose a room.";
  else if (!(rent > 0)) problem = `Set the rent for ${room.name} in Room rent first.`;
  else if (!(electric > 0 && water > 0)) problem = "Save the electricity and water rates first.";
  else if (!ready) problem = "Enter all four meter readings.";
  else if (eu < 0 || wu < 0) problem = "A current reading can't be lower than the previous one.";
  else if (!tenants.length) problem = `${room.name} has no tenants to bill.`;
  return { room, ep, ec, wp, wc, eu, wu, rent, eCost, wCost, total, tenants, electric, water, problem };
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
  if (!c.room) {
    box.innerHTML = `<span class="calc-note">The bill will be worked out here.</span>`;
    return;
  }
  const line = (label, value) => `<div class="calc-line"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;
  const shares = sharesOf(c);
  box.innerHTML =
    line(`Electricity · ${c.eu} kWh × ${peso(c.electric)}`, peso(c.eCost)) +
    line(`Water · ${c.wu} m³ × ${peso(c.water)}`, peso(c.wCost)) +
    line("Rent (fixed)", peso(c.rent)) +
    `<div class="calc-line calc-total"><span>Room total</span><strong>${esc(peso(c.total))}</strong></div>` +
    (shares.length
      ? `<span class="calc-note">Split equally among ${shares.length} tenant${shares.length === 1 ? "" : "s"}: ${esc(shares.map((s) => `${s.tenant.name} ${peso(s.total)}`).join(", "))}</span>`
      : "") +
    (c.problem ? `<span class="calc-note">${esc(c.problem)}</span>` : "");
}

function fillPrevious() {
  const room = state.rooms.find((r) => r.id === $("#mrRoom").value);
  const last = room ? lastReading(room.id) : null;
  $("#mrElecPrev").value = last ? last.electricCurr : "";
  $("#mrWaterPrev").value = last ? last.waterCurr : "";
  $("#mrElecCurr").value = "";
  $("#mrWaterCurr").value = "";
  $("#mrHint").textContent = !room
    ? "Choose a room to begin."
    : last
      ? `Previous readings come from ${monthLabel(last.month)}. You can still edit them.`
      : "No earlier reading for this room. Type the meter's starting numbers in the previous boxes.";
  renderCalc();
}

$("#mrRoom").addEventListener("change", fillPrevious);
["mrElecPrev", "mrElecCurr", "mrWaterPrev", "mrWaterCurr"].forEach((id) => $(`#${id}`).addEventListener("input", renderCalc));

$("#readingForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const err = $("#mrError");
  const showErr = (m) => { err.textContent = m; err.hidden = false; };
  err.hidden = true;

  const c = calcReading();
  const month = $("#mrMonth").value;
  const due = $("#mrDue").value;
  if (c.problem) return showErr(c.problem);
  if (!month) return showErr("Choose the month of this reading.");
  if (!due) return showErr("Choose a due date.");
  if (state.readings.some((r) => r.roomId === c.room.id && r.month === month))
    return showErr(`${c.room.name} already has bills for ${monthLabel(month)}.`);

  const count = c.tenants.length;
  const ok = await confirmDialog({
    title: `Create bills for ${c.room.name}?`,
    text: `${count} tenant${count === 1 ? "" : "s"} will each be billed and notified. Room total: ${peso(c.total)} for ${monthLabel(month)}.`,
    okLabel: "Create bills",
  });
  if (!ok) return;

  await run($("#mrSubmit"), async () => {
    const shares = sharesOf(c);
    const useAi = $("#mrAi").checked;
    const lang = $("#mrLang").value;
    const dueText = fmtDay(due);
    const note = `${monthLabel(month)}: electricity ${c.eu} kWh, water ${c.wu} m³`;
    let aiFailed = false;
    const batch = writeBatch(db);
    const readingRef = doc(collection(db, "meterReadings"));
    const billIds = [];

    for (const s of shares) {
      const person = state.users.find((u) => (u.uid || u.id) === s.tenant.uid);
      const rawName = String(s.tenant.name || (person ? displayName(person) : ""));
      const first = rawName.includes("@") ? "" : rawName.trim().split(/\s+/)[0];
      const items = { rent: s.rent, water: s.water, electricity: s.electricity, other: 0 };
      let message = standardMessage(first, items, s.total, dueText);
      if (useAi && !aiFailed) {
        try {
          message = await draftBillMessage({ firstName: first, roomName: c.room.name, items, total: s.total, dueDate: dueText, note: "", language: lang });
        } catch (error) {
          aiFailed = true;
          console.error(error);
          toast(`${explainAiError(error)} Standard messages were used instead.`, "error");
        }
      }
      const billRef = doc(collection(db, "bills"));
      billIds.push(billRef.id);
      batch.set(billRef, {
        userId: s.tenant.uid,
        userName: s.tenant.name,
        userEmail: person?.email || "",
        roomName: c.room.name,
        rent: s.rent, water: s.water, electricity: s.electricity, other: 0, total: s.total,
        dueDate: due,
        note,
        message,
        status: "unpaid",
        month,
        readingId: readingRef.id,
        createdAt: serverTimestamp(),
        sentBy: adminEmail,
      });
      queueNotification(batch, s.tenant.uid, "New bill", message, "bill", { billId: billRef.id });
    }

    batch.set(readingRef, {
      roomId: c.room.id, roomName: c.room.name, month,
      electricPrev: c.ep, electricCurr: c.ec, electricUsed: c.eu, electricRate: c.electric, electricCost: c.eCost,
      waterPrev: c.wp, waterCurr: c.wc, waterUsed: c.wu, waterRate: c.water, waterCost: c.wCost,
      rent: c.rent, total: c.total, dueDate: due,
      tenants: c.tenants.map((t) => ({ uid: t.uid, name: t.name })),
      billIds,
      createdAt: serverTimestamp(), createdBy: adminEmail,
    });
    await batch.commit();
    toast(`Bills sent to ${count} tenant${count === 1 ? "" : "s"} in ${c.room.name}.`, "success");
    $("#readingForm").reset();
    $("#mrMonth").value = localMonth();
    renderReadingRooms();
    fillPrevious();
  });
});

function renderReadings() {
  const list = [...state.readings].sort(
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
    : emptyRow("No readings yet", "Readings you enter will be saved here.", ICON.card);
}

const actions = {
  "set-status": (b) => setStatus(b.dataset.id, b.dataset.status),
  "occ-inc": (b) => changeOccupants(b.dataset.id, 1),
  "occ-dec": (b) => changeOccupants(b.dataset.id, -1),
  "remove-room": (b) => removeRoom(b.dataset.id),
  "remove-tenant": (b) => removeTenant(b.dataset.id, b.dataset.key),
  "confirm-reservation": (b) => decideReservation(b.dataset.id, "confirmed"),
  "reject-reservation": (b) => decideReservation(b.dataset.id, "rejected"),
  "confirm-repair": (b) => decideRepair(b.dataset.id, "confirmed"),
  "reject-repair": (b) => decideRepair(b.dataset.id, "rejected"),
  "mark-paid": (b) => markPaid(b.dataset.id),
  "approve-proof": (b) => decideProof(b.dataset.id, "approved"),
  "reject-proof": (b) => decideProof(b.dataset.id, "rejected"),
  "view-proof": (b) => viewProof(b.dataset.id),
  "save-rent": (b) => saveRent(b.dataset.id),
};
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || !actions[btn.dataset.action]) return;
  run(btn, () => actions[btn.dataset.action](btn));
});

function startApp(user) {
  adminEmail = user.email || "";
  $("#adminEmail").textContent = adminEmail || "—";
  $("#sidebarEmail").textContent = adminEmail || "Signed in";
  if (user.photoURL) profileImg.src = user.photoURL;

  renderRooms(); renderStats(); renderReservations(); renderRepairs();
  renderUserSelect(); renderBills(); renderPayments(); renderProofs(); renderAnnouncements(); updateTotal();
  renderRates(); renderRents(); renderReadingRooms(); renderReadings();
  $("#mrMonth").value = localMonth();
  fillPrevious();

  listen("rooms", "rooms", () => { renderRooms(); renderStats(); renderReservations(); renderTenantModal(); renderRents(); renderReadingRooms(); renderCalc(); });
  listen("reservations", "reservations", renderReservations);
  listen("repairRequests", "repairs", () => {
    queueTriage();
    renderRepairs();
  });
  listen("users", "users", () => { renderUserSelect(); renderTenantModal(); renderGateLog(); });
  listen("timelogs", "logs", renderGateLog);
  listen("bills", "bills", () => { renderBills(); renderProofs(); });
  listen("payments", "payments", renderPayments);
  listen("paymentProofs", "proofs", renderProofs);
  listen("announcements", "announcements", renderAnnouncements);
  listen("settings", "settings", renderRates);
  listen("meterReadings", "readings", renderReadings);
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