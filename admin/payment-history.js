import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, doc, getDoc, onSnapshot, writeBatch, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "index.html";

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

let bills = [];
let proofs = [];
let payments = [];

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

function queueNotification(batch, userId, title, message, type, extra = {}) {
  if (!userId) return;
  batch.set(doc(collection(db, "notifications")), {
    userId, title, message, type, read: false, createdAt: serverTimestamp(), ...extra,
  });
}

function proofItem(p) {
  const pending = true;
  const bill = bills.find((b) => b.id === p.billId);
  const differs = bill && Math.abs(Number(bill.total) - Number(p.amount)) > 0.009;
  const status = p.status === "approved" ? "confirmed" : p.status || "pending";
  const label = p.status === "approved" ? "Approved" : p.status === "rejected" ? "Rejected" : "Pending";
  return `
    <div class="req-item clickable" role="button" tabindex="0" data-action="open-proof" data-id="${esc(p.id)}" title="Click to see the details">
      ${p.imageData ? `<img class="proof-thumb" src="${esc(p.imageData)}" alt="Proof" />` : `<div class="avatar-initial">${esc(initials(p.userName))}</div>`}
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
      <div class="req-actions">
        <button class="btn btn-success btn-sm" type="button" data-action="approve-proof" data-id="${esc(p.id)}">Approve</button>
        <button class="btn btn-reject btn-sm" type="button" data-action="reject-proof" data-id="${esc(p.id)}">Reject</button>
      </div>
    </div>`;
}

function renderProofs() {
  const pending = proofs.filter(isPending).sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  $("#proofCount").textContent = pending.length;
  $("#proofList").innerHTML = pending.length
    ? pending.map(proofItem).join("")
    : emptyRow("Nothing to review", "New payment proofs from tenants will show up here.");
  renderStats();
  refreshDetail();
}

function renderPayments() {
  const list = [...payments].sort((a, b) => toMs(b.paidAt || b.createdAt) - toMs(a.paidAt || a.createdAt));
  $("#paymentCount").textContent = list.length;
  $("#paymentWrap").innerHTML = list.length
    ? `<div class="table-wrap"><table>
         <thead><tr><th>Tenant</th><th>Details</th><th>Method</th><th>Date</th><th>Amount</th></tr></thead>
         <tbody>${list
           .map(
             (p) => `<tr class="clickable-row" role="button" tabindex="0" data-action="open-payment" data-id="${esc(p.id)}" title="Click to see the details">
               <td class="strong">${esc(p.userName || p.userEmail || "—")}</td>
               <td>${esc(p.description || p.note || "Payment")}${p.referenceNo ? ` · Ref ${esc(p.referenceNo)}` : ""}</td>
               <td>${esc(p.method || "—")}</td>
               <td>${esc(fmtDate(p.paidAt || p.createdAt))}</td>
               <td class="amount">${esc(peso(p.amount))}</td>
             </tr>`
           )
           .join("")}</tbody>
       </table></div>`
    : emptyRow("No payments yet", "Payments will be recorded here when bills are paid.", ICON.card);
  renderStats();
}

function renderStats() {
  const total = payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  $("#paymentStats").innerHTML =
    statCard("Total collected", peso(total)) +
    statCard("Payments", payments.length) +
    statCard("Proofs to review", proofs.filter(isPending).length);
}

async function decideProof(id, decision) {
  const p = proofs.find((x) => x.id === id);
  if (!p || !isPending(p)) return;
  const bill = bills.find((b) => b.id === p.billId);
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
  closeModal($("#detailModal"));
  toast(approve ? "Payment approved." : "Proof rejected.", "success");
}

let detail = null;

const row = (label, value) => `<div class="detail-row"><span>${esc(label)}</span><strong>${esc(value)}</strong></div>`;

function showDetail(d) {
  detail = d;
  const { proof, payment } = d;
  const bill = bills.find((b) => b.id === (proof?.billId || payment?.billId));
  const name = proof?.userName || payment?.userName || bill?.userName || "Tenant";
  const amount = proof ? proof.amount : payment?.amount;
  const method = proof?.method || payment?.method || "—";
  const ref = proof?.referenceNo || payment?.referenceNo;
  let status = "Paid";
  if (proof && isPending(proof)) status = "Waiting for review";
  else if (proof && proof.status === "rejected") status = "Proof rejected";
  else if (proof && proof.status === "approved") status = "Approved";

  $("#detailTitle").textContent = name;
  $("#detailSub").textContent = proof ? `Payment proof · ${status}` : `${method} payment`;
  $("#detailBody").innerHTML =
    (proof?.imageData
      ? `<img src="${esc(proof.imageData)}" alt="Payment proof" />`
      : `<p class="tenant-empty">${proof ? "No screenshot was attached." : "No proof was sent for this payment. It was recorded directly by the admin."}</p>`) +
    `<div class="detail-list">` +
    row("Amount paid", peso(amount)) +
    row("Method", method) +
    (ref ? row("Reference number", ref) : "") +
    (bill ? row("Bill total", peso(bill.total)) : "") +
    (bill?.dueDate ? row("Bill due date", fmtDay(bill.dueDate)) : "") +
    row(proof ? "Submitted" : "Paid on", fmtDate(proof ? proof.createdAt : payment?.paidAt || payment?.createdAt)) +
    row("Status", status) +
    `</div>`;
  $("#detailFoot").innerHTML =
    (proof && isPending(proof)
      ? `<button class="btn btn-reject" type="button" data-action="reject-proof" data-id="${esc(proof.id)}">Reject</button>
         <button class="btn btn-success" type="button" data-action="approve-proof" data-id="${esc(proof.id)}">Approve</button>`
      : "") +
    `<button class="btn btn-ghost" type="button" data-close>Close</button>`;
  openModal($("#detailModal"));
}

function refreshDetail() {
  if (!detail || $("#detailModal").hidden) return;
  const proof = detail.proof ? proofs.find((p) => p.id === detail.proof.id) : null;
  if (detail.proof && !proof) return closeModal($("#detailModal"));
  showDetail({ proof, payment: detail.payment });
}

function openProof(id) {
  const proof = proofs.find((p) => p.id === id);
  if (proof) showDetail({ proof, payment: null });
}

function openPayment(id) {
  const payment = payments.find((p) => p.id === id);
  if (!payment) return;
  const proof = proofs
    .filter((p) => p.billId && p.billId === payment.billId && p.status === "approved")
    .sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt))[0] || null;
  showDetail({ proof, payment });
}

const actions = {
  "approve-proof": (b) => decideProof(b.dataset.id, "approved"),
  "reject-proof": (b) => decideProof(b.dataset.id, "rejected"),
  "open-proof": (b) => openProof(b.dataset.id),
  "open-payment": (b) => openPayment(b.dataset.id),
};
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || !actions[btn.dataset.action]) return;
  run(btn, () => actions[btn.dataset.action](btn));
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const el = e.target.closest("[data-action^='open-']");
  if (!el || e.target !== el) return;
  e.preventDefault();
  actions[el.dataset.action](el);
});

function startPage() {
  renderProofs();
  renderPayments();
  listen("bills", (items) => { bills = items; renderProofs(); });
  listen("paymentProofs", (items) => { proofs = items; renderProofs(); });
  listen("payments", (items) => { payments = items; renderPayments(); refreshDetail(); });
}