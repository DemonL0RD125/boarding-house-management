import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, query, where, onSnapshot, addDoc, updateDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN = "login.html";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => "PHP " + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const when = (ts) => (ts && ts.toDate ? ts.toDate().toLocaleString("en-PH", { dateStyle: "medium", timeStyle: "short" }) : "");
const newest = (a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0);
const empty = (title, text) => `<div class="empty-card"><h3>${title}</h3><p>${text}</p></div>`;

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

const capacity = (r) => (r.bedType === "double" ? r.decks * 2 : 1);
const roomLabel = (r) => (r.status === "occupied" && r.bedType === "double" ? `Occupied ${r.occupants || 0}/${capacity(r)}` : { available: "Available", occupied: "Occupied", reserved: "Reserved", maintenance: "Under Maintenance" }[r.status] || "Available");
const reservable = (r) => r.status === "available" || (r.status === "occupied" && r.bedType === "double" && (r.occupants || 0) < capacity(r));

const state = { me: null, rooms: [], reservations: [] };
const myName = () => state.me?.fullName || auth.currentUser?.displayName || auth.currentUser?.email || "Tenant";

const tenantLine = (r) =>
  r.tenants && r.tenants.length
    ? `<div class="room-tenants"><strong>${r.tenants.length > 1 ? "Tenants" : "Tenant"}:</strong> ${r.tenants.map((t) => esc(t.name)).join(", ")}</div>`
    : "";

const renderRooms = () => {
  const rooms = [...state.rooms]
    .sort((a, b) => a.floor - b.floor || String(a.name).localeCompare(String(b.name), undefined, { numeric: true }));
  $("roomList").innerHTML = rooms.length
    ? rooms.map((r) => {
        const mine = state.reservations.find((x) => x.roomId === r.id && x.status === "pending");
        const yours = (r.tenants || []).some((t) => t.uid === auth.currentUser?.uid);
        const badge = `<span class="badge ${yours && r.status === "occupied" ? "confirmed" : r.status}">${roomLabel(r)}</span>`;
        const action = yours
          ? `<button class="btn mine sm" type="button" disabled>Your room</button>`
          : !reservable(r)
          ? `<button class="btn sm" type="button" disabled>${r.status === "reserved" ? "Already reserved" : "Not available"}</button>`
          : mine
            ? `<button class="btn sm" type="button" disabled>Request pending</button>`
            : `<button class="btn primary sm" data-reserve="${r.id}" type="button">Reserve room</button>`;
        return `<article class="room-card">
          <div class="room-top"><div><div class="room-name">${esc(r.name)}</div>
          <div class="room-meta">${r.floor === 1 ? "1st" : "2nd"} floor &bull; ${r.bedType === "double" ? `Double deck (${capacity(r)} beds)` : "Single bed"}</div></div>
          ${badge}</div>${tenantLine(r)}${action}</article>`;
      }).join("")
    : empty("No rooms yet", "Rooms added by your landlord will appear here.");
};

$("roomList").addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-reserve]");
  if (!btn) return;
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
    await addDoc(collection(db, "repairs"), {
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

const renderBills = (items) => {
  const list = items.sort(newest);
  $("billList").innerHTML = list.length
    ? list.map((b) => `<div class="item"><div><div class="item-title">${esc(b.type)} bill</div>
        <div class="item-sub">Due ${esc(b.dueDate)}${b.note ? " &bull; " + esc(b.note) : ""}</div><div class="item-time">Sent ${when(b.createdAt)}</div></div>
        <div class="item-end"><span class="amount">${money(b.amount)}</span><span class="badge ${b.status}">${b.status === "paid" ? "Paid" : "Unpaid"}</span></div></div>`).join("")
    : empty("No bills yet", "Your rent, water and electricity bills will show up here.");
};

const renderNotifs = (items) => {
  const list = items.filter((n) => !n.read).sort(newest);
  $("billCount").hidden = !list.length;
  $("billCount").textContent = list.length;
  $("notifList").innerHTML = list.map((n) => `<div class="item alert"><div><div class="item-title">${esc(n.title)}</div>
    <div class="item-sub">${esc(n.message)}</div><div class="item-time">${when(n.createdAt)}</div></div>
    <button class="btn sm" data-read="${n.id}" type="button">Mark as read</button></div>`).join("");
};

$("notifList").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-read]");
  if (btn) updateDoc(doc(db, "notifications", btn.dataset.read), { read: true }).catch(console.error);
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

  onSnapshot(doc(db, "users", user.uid), (snap) => {
    state.me = snap.exists() ? snap.data() : null;
    if (state.me?.role === "admin") return (location.href = "../admin/admin.html");
    setAvatar(state.me?.photo || "");
  });

  onSnapshot(collection(db, "rooms"), (snap) => {
    state.rooms = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderRooms();
  }, console.error);

  onSnapshot(query(collection(db, "reservations"), where("userId", "==", user.uid)), (snap) => {
    state.reservations = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderRooms();
  }, console.error);

  listen("repairs", user.uid, renderRepairs);
  listen("bills", user.uid, renderBills);
  listen("notifications", user.uid, renderNotifs);
});