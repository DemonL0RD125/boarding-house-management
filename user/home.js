import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, query, where, onSnapshot, addDoc, updateDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { openPaymentProof } from "./payment-proof.js";
import "./chatbot.js";
import { LOGO } from "./logo.js";

const LOGIN = "../index.html";
const $ = (id) => document.getElementById(id);

const LOCK_SELECTOR = [
  '[aria-modal="true"]:not([hidden])',
  ".overlay.show",
  "[data-scroll-lock]:not([hidden])"
].join(",");

let scrollLocked = false;
let lockedY = 0;

const setScrollLock = (on) => {
  if (on === scrollLocked) return;
  const body = document.body.style;
  const root = document.documentElement;
  if (on) {
    lockedY = window.scrollY;
    const gap = window.innerWidth - root.clientWidth;
    body.position = "fixed";
    body.top = `-${lockedY}px`;
    body.left = "0";
    body.right = "0";
    body.width = "100%";
    if (gap > 0) body.paddingRight = `${gap}px`;
  } else {
    body.position = body.top = body.left = body.right = body.width = body.paddingRight = "";
    window.scrollTo({ top: lockedY, behavior: "instant" });
  }
  root.classList.toggle("scroll-locked", on);
  scrollLocked = on;
};

const syncScrollLock = () => setScrollLock(Boolean(document.querySelector(LOCK_SELECTOR)));

new MutationObserver(syncScrollLock).observe(document.body, {
  subtree: true,
  childList: true,
  attributes: true,
  attributeFilter: ["hidden", "class", "open", "style", "aria-modal", "data-scroll-lock"]
});
window.addEventListener("pageshow", syncScrollLock);
syncScrollLock();
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "PHP " + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const when = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "");
const newest = (a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
const empty = (title, text) => `<div class="empty-card"><h3>${title}</h3><p>${text}</p></div>`;
const fmtDay = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString("en-PH", { dateStyle: "medium" });
};
const fmtTime = (hhmm) => {
  if (!hhmm) return "";
  const [h, m] = String(hhmm).split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return "";
  try {
    const date = new Date(2000, 0, 1, h, m);
    if (isNaN(date.getTime())) return "";
    return date.toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });
  } catch (e) {
    return "";
  }
};

$("brandLogo").src = LOGO;
const navButtons = document.querySelectorAll(".nav-btn[data-target]");
const views = document.querySelectorAll(".view");
const pageTitle = $("pageTitle");
const sidebar = $("sidebar");
const overlay = $("overlay");
const profileImg = $("profileImg");

const defaultAvatar =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eef0ff"/><circle cx="32" cy="25" r="11" fill="#818cf8"/><path d="M10 60c2-13 12-20 22-20s20 7 22 20z" fill="#818cf8"/></svg>`
  );

const showSection = (targetId) => {
  const button = document.querySelector(`.nav-btn[data-target="${targetId}"]`);
  const view = $(targetId);
  if (!button || !view) return;
  navButtons.forEach((b) => b.classList.remove("active"));
  views.forEach((v) => v.classList.remove("active"));
  button.classList.add("active");
  view.classList.add("active");
  pageTitle.textContent = button.querySelector(".nav-text").textContent;
  document.title = `${pageTitle.textContent} | Boarding House Utility & Rent Billing System`;
};

const openSidebar = () => {
  sidebar.classList.add("open");
  overlay.classList.add("show");
};

const closeSidebar = () => {
  sidebar.classList.remove("open");
  overlay.classList.remove("show");
};

navButtons.forEach((btn) =>
  btn.addEventListener("click", () => {
    showSection(btn.dataset.target);
    history.replaceState(null, "", `#${btn.dataset.target}`);
    closeSidebar();
  })
);

const initial = location.hash.replace("#", "");
if (initial) showSection(initial);

$("menuToggle").addEventListener("click", openSidebar);
overlay.addEventListener("click", closeSidebar);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeSidebar());
$("logoutBtn").addEventListener("click", () => signOut(auth).then(() => (location.href = LOGIN)));

const setAvatar = (photo) => {
  profileImg.classList.toggle("is-icon", !photo);
  profileImg.src = photo || defaultAvatar;
};

profileImg.addEventListener("error", () => setAvatar(""));
setAvatar("");

const STATUS_LABELS = { available: "Available", occupied: "Occupied", reserved: "Reserved", maintenance: "Under Maintenance" };
const tenantsOf = (r) => {
  if (Array.isArray(r.tenants) && r.tenants.length) return r.tenants.filter((t) => t && (t.uid || t.name));
  if (r.reservedFor || r.reservedUserId) return [{ uid: r.reservedUserId || null, name: r.reservedFor || "Tenant" }];
  return [];
};
const capacityOf = (r) => Number(r.capacity) || (r.bedType === "double" ? (Number(r.deckCount) || 1) * 2 : 1);
const occupantsOf = (r) => Math.min(capacityOf(r), Math.max(Number(r.occupants) || 0, tenantsOf(r).length));
const statusOf = (r) => {
  if (r.status === "maintenance") return "maintenance";
  if (tenantsOf(r).some((t) => t.reserved)) return "reserved";
  if (r.status === "reserved" && !r.reservedFor && !r.reservedUserId) return "reserved";
  return occupantsOf(r) >= capacityOf(r) ? "occupied" : "available";
};
const roomLabel = (r) => {
  const status = statusOf(r);
  const occupants = occupantsOf(r);
  const counted = status === "occupied" || (status === "available" && occupants > 0);
  return counted && capacityOf(r) > 1 ? `${STATUS_LABELS[status]} ${occupants}/${capacityOf(r)}` : STATUS_LABELS[status];
};
const livesIn = (r) => tenantsOf(r).some((t) => t.uid === auth.currentUser?.uid);

const state = { me: null, rooms: [], reservations: [], bills: [], notifs: [], proofs: [], announcements: [], admins: [] };
const myName = () => state.me?.fullName || auth.currentUser?.displayName || auth.currentUser?.email || "Tenant";

const photosOf = (r) => (Array.isArray(r.photos) ? r.photos.filter((p) => typeof p === "string" && p.startsWith("data:image/")) : []);
const bedsText = (r) => (r.bedType === "double" ? `Double deck (${capacityOf(r)} beds)` : "Single bed");
const floorText = (r) => `${r.floor === 1 ? "1st" : "2nd"} floor`;
const badgeClass = (r) => (livesIn(r) && statusOf(r) !== "reserved" ? "confirmed" : statusOf(r));
const coverOf = (r) => {
  const photos = photosOf(r);
  if (!photos.length) return "";
  return `<button class="room-cover" type="button" data-view="${r.id}" aria-label="View pictures of ${esc(r.name)}">
    <img src="${esc(photos[0])}" alt="" />${photos.length > 1 ? `<span class="room-count">${photos.length} photos</span>` : ""}</button>`;
};

const tenantLine = (r) => {
  if (!livesIn(r)) return "";
  const people = tenantsOf(r);
  return `<div class="room-tenants"><strong>${people.length > 1 ? "Tenants" : "Tenant"}:</strong> ${people.map((t) => esc(t.name) + (t.reserved ? " (reserved)" : "")).join(", ")}</div>`;
};

const renderRooms = () => {
  const rooms = [...state.rooms]
    .sort((a, b) => a.floor - b.floor || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  const pending = state.reservations.filter((x) => x.status === "pending");
  const hasRoom = state.rooms.some(livesIn);
  const off = (text, extra = "") => `<button class="btn${extra} sm" type="button" disabled>${text}</button>`;
  $("roomList").innerHTML = rooms.length
    ? rooms.map((r) => {
        const status = statusOf(r);
        const yours = livesIn(r);
        const left = capacityOf(r) - occupantsOf(r);
        const badge = `<span class="badge ${badgeClass(r)}">${roomLabel(r)}</span>`;
        let action = `<button class="btn primary sm" data-reserve="${r.id}" type="button">Reserve</button>`;
        const held = tenantsOf(r).some((t) => t.uid === auth.currentUser?.uid && t.reserved);
        if (yours) action = off(held ? "Reserved for you" : "Your room", " mine");
        else if (status !== "available") action = off({ occupied: "Room full", reserved: "Already reserved", maintenance: "Not available" }[status]);
        else if (pending.some((x) => x.roomId === r.id)) action = off("Request pending");
        else if (hasRoom) action = off("You already have a room");
        else if (pending.length) action = off("You have a pending request");
        const free = status === "available" && capacityOf(r) > 1 ? ` &bull; ${left} ${left === 1 ? "bed" : "beds"} left` : "";
        return `<article class="room-card" data-room="${r.id}">${coverOf(r)}
          <div class="room-top"><div><button class="room-name" type="button" data-view="${r.id}">${esc(r.name)}</button>
          <div class="room-meta">${floorText(r)} &bull; ${bedsText(r)}${free}</div></div>
          ${badge}</div>${tenantLine(r)}${action}</article>`;
      }).join("")
    : empty("No rooms yet", "Rooms added by your landlord will appear here.");
  renderRoomModal();
};

let openRoomId = null;
let photoIndex = 0;
let roomOpener = null;

const renderRoomModal = () => {
  if (!openRoomId) return;
  const r = state.rooms.find((x) => x.id === openRoomId);
  if (!r) return closeRoom();
  const photos = photosOf(r);
  photoIndex = Math.min(photoIndex, Math.max(0, photos.length - 1));
  $("roomModalTitle").textContent = r.name;
  $("roomGallery").innerHTML = photos.length
    ? `<div class="gallery-main"><img src="${esc(photos[photoIndex])}" alt="${esc(r.name)}, picture ${photoIndex + 1} of ${photos.length}" />
        ${photos.length > 1 ? `<button class="gallery-nav prev" type="button" data-step="-1" aria-label="Previous picture">&lsaquo;</button>
        <button class="gallery-nav next" type="button" data-step="1" aria-label="Next picture">&rsaquo;</button>` : ""}</div>
      ${photos.length > 1 ? `<div class="gallery-thumbs">${photos.map((p, i) => `<button type="button" data-photo="${i}" aria-label="Show picture ${i + 1}" aria-pressed="${i === photoIndex}"><img src="${esc(p)}" alt="" /></button>`).join("")}</div>` : ""}`
    : `<p class="gallery-empty">No pictures yet.</p>`;
  const left = statusOf(r) === "available" ? capacityOf(r) - occupantsOf(r) : 0;
  const rows = [
    ["Status", `<span class="badge ${badgeClass(r)}">${roomLabel(r)}</span>`],
    ["Floor", floorText(r)],
    ["Bed type", bedsText(r)],
    ["Capacity", `${capacityOf(r)} ${capacityOf(r) === 1 ? "person" : "people"}`],
    ["Beds left", left],
    ["Monthly rent", Number(r.rent) ? money(r.rent) : "Ask your landlord"]
  ];
  $("roomInfo").innerHTML = rows.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("");
};

const openRoom = (id) => {
  openRoomId = id;
  photoIndex = 0;
  roomOpener = id;
  $("roomModal").hidden = false;
  renderRoomModal();
  $("roomClose").focus();
};

const closeRoom = () => {
  if (!openRoomId) return;
  openRoomId = null;
  $("roomModal").hidden = true;
  $("roomList").querySelector(`[data-view="${roomOpener}"]`)?.focus();
};

const stepPhoto = (step) => {
  const r = state.rooms.find((x) => x.id === openRoomId);
  const total = r ? photosOf(r).length : 0;
  if (total < 2) return;
  photoIndex = (photoIndex + step + total) % total;
  renderRoomModal();
};

$("roomGallery").addEventListener("click", (e) => {
  const step = e.target.closest("[data-step]");
  const thumb = e.target.closest("[data-photo]");
  if (step) {
    stepPhoto(Number(step.dataset.step));
    $("roomGallery").querySelector(`[data-step="${step.dataset.step}"]`)?.focus();
  }
  if (thumb) {
    photoIndex = Number(thumb.dataset.photo);
    renderRoomModal();
    $("roomGallery").querySelector(`[data-photo="${photoIndex}"]`)?.focus();
  }
});

$("roomModal").addEventListener("click", (e) => {
  if (e.target === $("roomModal")) closeRoom();
});
$("roomClose").addEventListener("click", closeRoom);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeRoom();
  if (openRoomId && e.key === "ArrowLeft") stepPhoto(-1);
  if (openRoomId && e.key === "ArrowRight") stepPhoto(1);
});

$("roomList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-reserve]");
  if (!btn) {
    const card = e.target.closest("[data-room]");
    if (card && !e.target.closest("button:disabled")) openRoom(card.dataset.room);
    return;
  }
  const room = state.rooms.find((r) => r.id === btn.dataset.reserve);
  if (!room) return;
  btn.disabled = true;
  try {
    await addDoc(collection(db, "reservations"), {
      userId: auth.currentUser.uid,
      userName: myName(),
      roomId: room.id,
      roomName: room.name,
      status: "pending",
      createdAt: serverTimestamp()
    });
  } catch (err) {
    console.error(err);
    btn.disabled = false;
    alert("Could not send your reservation. Try again.");
  }
});

const renderRepairs = (items) => {
  const list = items.sort(newest);
  $("repairList").innerHTML = list.length
    ? list.map((r) => `<div class="item"><div><div class="item-title">${esc(r.title)}</div>
        <div class="item-sub">${esc(r.description)}</div><div class="item-time">${when(r.createdAt)}</div></div>
        <span class="badge ${r.status}">${{ pending: "Pending", confirmed: "Confirmed", rejected: "Rejected" }[r.status] || r.status}</span></div>`).join("")
    : empty("No repair requests", "Submitted requests will be listed here.");
};

$("repairForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  try {
    await addDoc(collection(db, "repairRequests"), {
      userId: auth.currentUser.uid,
      userName: myName(),
      title: $("repairTitle").value.trim(),
      roomName: $("repairRoom").value.trim(),
      description: $("repairDesc").value.trim(),
      status: "pending",
      createdAt: serverTimestamp()
    });
    e.target.reset();
  } catch (err) {
    console.error(err);
    alert("Could not send your request. Try again.");
  }
  btn.disabled = false;
});

const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const num = (v) => {
  const n = Number(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const cap = (s) => String(s || "").charAt(0).toUpperCase() + String(s || "").slice(1);
const dueText = (d) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d || "")
    ? new Date(d + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
    : String(d || "");
const firstName = () => state.me?.firstName || String(myName()).split(" ")[0];

const parseMessage = (text) => {
  const body = String(text || "");
  const items = [...body.matchAll(/\*\s*([A-Za-z][A-Za-z ]*?):\s*(?:₱|PHP\s*)?([\d,]+(?:\.\d+)?)/g)].map((m) => ({ label: m[1].trim(), amount: num(m[2]) }));
  const total = body.match(/Total:\s*(?:₱|PHP\s*)?([\d,]+(?:\.\d+)?)/i);
  return { items, total: total ? num(total[1]) : 0 };
};

const noteFor = (b) => {
  const byId = state.notifs.find((n) => n.billId === b.id && (!n.type || n.type === "bill"));
  if (byId) return byId;
  const t = b.createdAt?.seconds;
  if (!t) return null;
  return state.notifs
    .filter((n) => (!n.type || n.type === "bill") && n.createdAt?.seconds && Math.abs(n.createdAt.seconds - t) <= 120)
    .sort((x, y) => Math.abs(x.createdAt.seconds - t) - Math.abs(y.createdAt.seconds - t))[0] || null;
};

const detailsOf = (b) => {
  const note = noteFor(b);
  const parsed = note ? parseMessage(note.message) : { items: [], total: 0 };
  let items = [];
  if (Array.isArray(b.items) && b.items.length) {
    items = b.items.map((i) => ({ label: i.label || i.name || i.type || "Item", amount: num(i.amount) }));
  } else {
    items = [["Rent", b.rent], ["Water", b.water], ["Electricity", b.electricity]]
      .filter(([, v]) => v !== undefined && v !== null && v !== "")
      .map(([label, v]) => ({ label, amount: num(v) }));
  }
  if (!items.length) items = parsed.items;
  if (!items.length) items = [{ label: b.type && !/^bill$/i.test(b.type) ? cap(b.type) : "Bill", amount: num(b.amount) }];
  const sum = items.reduce((s, i) => s + i.amount, 0);
  const total = num(b.amount) || num(b.total) || num(b.totalAmount) || parsed.total || sum;
  return { items, total };
};

let readIds = new Set();
const readKey = () => `readBills:${auth.currentUser?.uid}`;
const loadRead = () => {
  try {
    readIds = new Set(JSON.parse(localStorage.getItem(readKey()) || "[]"));
  } catch (e) {
    readIds = new Set();
  }
};
const saveRead = () => {
  try {
    localStorage.setItem(readKey(), JSON.stringify([...readIds]));
  } catch (e) {
    console.error(e);
  }
};
const isUnread = (b) => {
  const note = noteFor(b);
  return note ? !note.read : !readIds.has(b.id);
};

const renderBills = () => {
  const list = [...state.bills].sort(newest);
  $("billList").innerHTML = list.length
    ? list.map((b) => {
        const { total } = detailsOf(b);
        const title = b.type && !/^bill$/i.test(b.type) ? `${esc(cap(b.type))} bill` : "Boarding house bill";
        const paid = b.status === "paid";
        const unread = isUnread(b);
        return `<div class="item clickable${unread ? " unread" : ""}" role="button" tabindex="0" data-bill="${b.id}">
          <div><div class="item-title">${title}${unread ? ' <span class="new-tag">New</span>' : ""}</div>
          <div class="item-sub">Due ${esc(dueText(b.dueDate))}${b.note ? " &bull; " + esc(b.note) : ""}</div>
          <div class="item-time">Sent ${when(b.createdAt)} &bull; Click to view details</div></div>
          <div class="item-end"><span class="amount">${money(total)}</span><span class="badge ${paid ? "paid" : "unpaid"}">${paid ? "Paid" : "Unpaid"}</span></div></div>`;
      }).join("")
    : empty("No bills yet", "Your rent, water and electricity bills will show up here.");
  updateBadge();
  syncProofBtn();
};

const updateBadge = () => {
  const unread = state.bills.filter(isUnread).length;
  $("billCount").hidden = !unread;
  $("billCount").textContent = unread;
};

let openBillId = null;

const syncProofBtn = () => {
  const btn = $("billProof");
  const b = state.bills.find((x) => x.id === openBillId);
  $("billPrint").hidden = !b || b.status !== "paid" || $("billModal").hidden;
  if (!b || b.status === "paid" || $("billModal").hidden) {
    btn.hidden = true;
    return;
  }
  const mine = state.proofs.filter((p) => p.billId === b.id).sort(newest);
  const last = mine[0];
  btn.hidden = false;
  if (last && last.status === "pending") {
    btn.disabled = true;
    btn.textContent = "Proof pending review";
  } else {
    btn.disabled = false;
    btn.textContent = last && last.status === "rejected" ? "Send a new proof" : "Pay";
  }
};

$("billProof").addEventListener("click", () => {
  const b = state.bills.find((x) => x.id === openBillId);
  if (!b) return;
  openPaymentProof({ id: b.id, total: detailsOf(b).total, userName: myName() });
});

const printReceipt = async () => {
  const b = state.bills.find((x) => x.id === openBillId);
  if (!b || b.status !== "paid") return;
  const { items, total } = detailsOf(b);
  const uid = auth.currentUser?.uid;
  const rooms = state.rooms.filter((r) => tenantsOf(r).some((t) => t.uid === uid)).map((r) => r.name).join(", ");
  const proof = state.proofs
    .filter((p) => p.billId === b.id && ["approved", "paid", "confirmed"].includes(String(p.status).toLowerCase()))
    .sort(newest)[0];
  const ref = proof && (proof.reference || proof.referenceNo || proof.refNo || proof.referenceNumber);
  const paidTs = b.paidAt || proof?.reviewedAt || proof?.handledAt || proof?.approvedAt || proof?.updatedAt || proof?.createdAt;
  const paidOn = paidTs?.toDate ? when(paidTs) : "";
  const method = proof?.method ? cap(String(proof.method)) : "";
  const amountPaid = proof && num(proof.amount) > 0 ? num(proof.amount) : total;
  const printed = new Date().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" });
  const row = (label, value) => (value ? `<div><dt>${label}</dt><dd>${esc(value)}</dd></div>` : "");
  const receiptNo = `RC-${String(b.id).slice(0, 8).toUpperCase()}`;
  $("printSheet").innerHTML = `
    <header class="ps-head">
      <img class="ps-logo" src="${LOGO}" alt="CASA MÍA logo" onerror="this.hidden = true" />
      <div class="ps-brand"><h1>CASA MÍA</h1><p>Utility &amp; Rent Billing</p></div>
      <div class="ps-doc"><strong>Official receipt</strong><span>${esc(receiptNo)}</span></div>
    </header>
    <p class="ps-status">PAID</p>
    <dl class="ps-meta">
      ${row("Tenant", myName())}
      ${row("Room", rooms)}
      ${row("Bill due date", dueText(b.dueDate))}
      ${row("Paid on", paidOn)}
      ${row("Method", method)}
      ${row("Reference no.", ref)}
    </dl>
    <table>
      <thead><tr><th>Description</th><th>Amount</th></tr></thead>
      <tbody>${items.map((i) => `<tr><td>${esc(i.label)}</td><td>${peso(i.amount)}</td></tr>`).join("")}</tbody>
      <tfoot><tr><td>Amount paid</td><td>${peso(amountPaid)}</td></tr></tfoot>
    </table>
    <p class="ps-note">Thank you for your payment. Keep this receipt for your records.</p>
    <p class="ps-foot">Printed ${esc(printed)}</p>`;
  await $("printSheet").querySelector(".ps-logo").decode().catch(() => {}); // print only after the logo is ready
  window.print();
};

const openBill = (id) => {
  const b = state.bills.find((x) => x.id === id);
  if (!b) return;
  openBillId = id;
  const { items, total } = detailsOf(b);
  const paid = b.status === "paid";
  $("billLetter").innerHTML = `<p>Hi ${esc(firstName())},</p>
    <p>Your new bill is ready.</p>
    <ul>${items.map((i) => `<li>${esc(i.label)}: ${peso(i.amount)}</li>`).join("")}</ul>
    <p class="letter-total">Total: ${peso(total)}<br><span>Due date: ${esc(dueText(b.dueDate))}</span></p>
    <p>Please pay by the due date. Thank you!</p>`;
  $("billStatus").className = `badge ${paid ? "paid" : "unpaid"}`;
  $("billStatus").textContent = paid ? "Paid" : "Unpaid";
  $("billModal").hidden = false;
  syncProofBtn();
  $("billOk").focus();
  const note = noteFor(b);
  if (note && !note.read) updateDoc(doc(db, "notifications", note.id), { read: true }).catch(console.error);
  readIds.add(b.id);
  saveRead();
  renderBills();
};

const closeBill = () => {
  $("billModal").hidden = true;
  openBillId = null;
};

$("billList").addEventListener("click", (e) => {
  const card = e.target.closest("[data-bill]");
  if (card) openBill(card.dataset.bill);
});

$("billList").addEventListener("keydown", (e) => {
  const card = e.target.closest("[data-bill]");
  if (card && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openBill(card.dataset.bill);
  }
});

$("billModal").addEventListener("click", (e) => {
  if (e.target === $("billModal")) closeBill();
});
$("billClose").addEventListener("click", closeBill);
$("billOk").addEventListener("click", closeBill);
$("billPrint").addEventListener("click", printReceipt);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeBill());

let annSeen = 0;
let annViewed = false;
const annKey = () => `annSeen:${auth.currentUser?.uid}`;
const annTime = (a) => (a.createdAt?.seconds || 0) * 1000 || Date.now();

const freshNotices = new Set();
const noticesOf = () => state.notifs.filter((n) => n.type === "notice");

const photoOf = (u) => (typeof u?.photo === "string" && u.photo.startsWith("data:image/") ? u.photo : "");
const adminPhoto = (item) => {
  const sender = state.admins.find((u) => item.sentBy && u.email === item.sentBy);
  return photoOf(sender) || photoOf({ photo: item.sentByPhoto }) || state.admins.map(photoOf).find(Boolean) || defaultAvatar;
};
const adminAvatar = (item) => `<img class="ann-avatar" src="${esc(adminPhoto(item))}" alt="Admin" />`;

const renderAnnouncements = () => {
  const notices = noticesOf();
  notices.forEach((n) => !n.read && freshNotices.add(n.id));
  const list = [
    ...state.announcements.map((a) => ({ ...a, kind: "public" })),
    ...notices.map((n) => ({ ...n, kind: "private" })),
  ].sort(newest);
  $("announceList").innerHTML = list.length
    ? list.map((a) => {
        const isNew = a.kind === "private" ? freshNotices.has(a.id) : annTime(a) > annSeen;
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
        const detailsHtml = details.length ? `<div class="ann-details">${details.join("<br>")}</div>` : "";
        return `<div class="item ann-item${isNew ? " unread" : ""}">${adminAvatar(a)}<div class="ann-main">
          <div class="item-title">${esc(a.title)}${a.kind === "private" ? ' <span class="new-tag">Private</span>' : ""}${isNew ? ' <span class="new-tag">New</span>' : ""}</div>
          ${detailsHtml}
          <div class="item-sub ann-body">${esc(a.message)}</div>
          <div class="item-time">${when(a.createdAt)}</div></div></div>`;
      }).join("")
    : empty("No announcements", "Notices from your landlord will show up here.");
  const fresh = (annViewed ? 0 : state.announcements.filter((a) => annTime(a) > annSeen).length) + notices.filter((n) => !n.read).length;
  $("announceCount").hidden = !fresh;
  $("announceCount").textContent = fresh;
  if ($("announcements").classList.contains("active")) {
    markAnnouncementsSeen();
    markNoticesRead();
  }
};

const markNoticesRead = () => {
  noticesOf()
    .filter((n) => !n.read)
    .forEach((n) => updateDoc(doc(db, "notifications", n.id), { read: true }).catch(console.error));
};

const markAnnouncementsSeen = () => {
  if (annViewed || !auth.currentUser) return;
  annViewed = true;
  try {
    localStorage.setItem(annKey(), String(Date.now()));
  } catch (e) {
    console.error(e);
  }
  $("announceCount").hidden = true;
};

document.querySelector('.nav-btn[data-target="announcements"]').addEventListener("click", () => {
  markAnnouncementsSeen();
  markNoticesRead();
  renderAnnouncements();
});

const listen = (col, uid, render) =>
  onSnapshot(
    query(collection(db, col), where("userId", "==", uid)),
    (snap) => render(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => console.error(col, err)
  );

onAuthStateChanged(auth, (user) => {
  if (!user) return (location.href = LOGIN);

  const pending = sessionStorage.getItem("pendingScan");
  if (pending) {
    sessionStorage.removeItem("pendingScan");
    return (location.href = `scan.html?c=${encodeURIComponent(pending)}`);
  }

  loadRead();
  try {
    annSeen = Number(localStorage.getItem(annKey())) || 0;
  } catch (e) {
    annSeen = 0;
  }

  onSnapshot(doc(db, "users", user.uid), (snap) => {
    state.me = snap.exists() ? snap.data() : null;
    if (state.me?.role === "admin") return (location.href = "../admin/admin.html");
    setAvatar(state.me?.photo || "");
    renderBills();
  });

  onSnapshot(collection(db, "rooms"), (snap) => {
    state.rooms = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderRooms();
  }, console.error);

  onSnapshot(query(collection(db, "reservations"), where("userId", "==", user.uid)), (snap) => {
    state.reservations = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderRooms();
  }, console.error);

  listen("repairRequests", user.uid, renderRepairs);
  listen("bills", user.uid, (items) => {
    state.bills = items;
    renderBills();
  });
  listen("paymentProofs", user.uid, (items) => {
    state.proofs = items;
    syncProofBtn();
  });
  onSnapshot(query(collection(db, "users"), where("role", "==", "admin")), (snap) => {
    state.admins = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAnnouncements();
  }, (err) => console.error("admin profile", err));
  onSnapshot(collection(db, "announcements"), (snap) => {
    state.announcements = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderAnnouncements();
  }, console.error);
  listen("notifications", user.uid, (items) => {
    state.notifs = items;
    renderBills();
    renderAnnouncements();
  });
});