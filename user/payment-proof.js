import { auth, db } from "../firebase-config.js";
import {
  collection, addDoc, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const METHODS = ["GCash", "Maya", "Bank transfer", "Other"];
const MAX_SIDE = 900;
const MAX_CHARS = 300000;

const css = `
.pp-modal{position:fixed;inset:0;z-index:2000;display:flex;align-items:center;justify-content:center;padding:16px}
.pp-modal[hidden]{display:none}
.pp-backdrop{position:absolute;inset:0;background:rgba(15,23,42,.45)}
.pp-card{position:relative;width:100%;max-width:440px;max-height:92vh;overflow:auto;background:#fff;border-radius:20px;padding:24px;box-shadow:0 24px 60px rgba(15,23,42,.25);font-family:inherit;color:#0f172a}
.pp-card h3{margin:0 0 4px;font-size:20px;font-weight:800}
.pp-card p.pp-sub{margin:0 0 18px;color:#475569;font-size:14px}
.pp-field{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
.pp-field label{font-size:13px;font-weight:700}
.pp-field input,.pp-field select{padding:11px 13px;border:1px solid #e2e8f0;border-radius:12px;font:inherit;font-size:14px;background:#fff}
.pp-field input:focus,.pp-field select:focus{outline:none;border-color:#4f46e5;box-shadow:0 0 0 4px rgba(79,70,229,.15)}
.pp-field input[readonly]{background:#f8fafc;color:#475569;cursor:default}
.pp-preview{width:100%;max-height:180px;object-fit:contain;border-radius:12px;border:1px solid #e2e8f0;margin-top:8px}
.pp-error{color:#be123c;font-size:13px;min-height:18px;margin:0 0 10px}
.pp-warn{display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border-radius:12px;background:#fff4dc;border:1px solid #f6dc9f;color:#b45309;font-size:13px;font-weight:600;margin-bottom:12px}
.pp-warn[hidden]{display:none}
.pp-warn svg{flex-shrink:0;width:17px;height:17px;margin-top:1px}
.pp-warn-text{flex:1}
.pp-warn-text strong{display:block;margin-bottom:2px}
.pp-actions{display:flex;gap:10px;justify-content:flex-end}
.pp-btn{padding:11px 18px;border-radius:12px;border:1px solid #e2e8f0;background:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer}
.pp-btn.primary{background:#4f46e5;border-color:#4f46e5;color:#fff}
.pp-btn:disabled{opacity:.6;cursor:not-allowed}
`;

let root = null;
let current = null;
let imageData = "";

function ensureUi() {
  if (root) return;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  root = document.createElement("div");
  root.className = "pp-modal";
  root.hidden = true;
  root.innerHTML = `
    <div class="pp-backdrop" data-pp-close></div>
    <form class="pp-card" id="ppForm" novalidate>
      <h3>Send payment proof</h3>
      <p class="pp-sub" id="ppSub"></p>
      <div class="pp-field">
        <label for="ppMethod">Payment method</label>
        <select id="ppMethod">${METHODS.map((m) => `<option>${m}</option>`).join("")}</select>
      </div>
      <div class="pp-field">
        <label for="ppRef">Reference number</label>
        <input id="ppRef" maxlength="40" autocomplete="off" placeholder="e.g. 1234 567 890123" />
      </div>
      <div class="pp-warn" id="ppDupWarn" hidden>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        <span class="pp-warn-text"><strong>Duplicate reference number detected</strong>This reference number has already been used in another payment proof. Please double-check your receipt. You may still submit and the admin will review it.</span>
      </div>
      <div class="pp-field">
        <label for="ppAmount">Amount Payable (₱)</label>
        <input id="ppAmount" type="number" min="0" step="0.01" readonly />
      </div>
      <div class="pp-field">
        <label for="ppFile">Screenshot of receipt</label>
        <input id="ppFile" type="file" accept="image/*" />
        <img class="pp-preview" id="ppPreview" alt="Receipt preview" hidden />
      </div>
      <p class="pp-error" id="ppError" role="alert"></p>
      <div class="pp-actions">
        <button type="button" class="pp-btn" data-pp-close>Cancel</button>
        <button type="submit" class="pp-btn primary" id="ppSubmit">Send proof</button>
      </div>
    </form>`;
  document.body.appendChild(root);

  root.addEventListener("click", (e) => {
    if (e.target.closest("[data-pp-close]")) close();
  });
  root.querySelector("#ppFile").addEventListener("change", onFile);
  root.querySelector("#ppRef").addEventListener("input", onRefInput);
  root.querySelector("#ppForm").addEventListener("submit", onSubmit);
}

function close() {
  if (root) root.hidden = true;
  current = null;
  imageData = "";
}

function setError(text) {
  root.querySelector("#ppError").textContent = text || "";
}

let dupCheckTimer = null;

async function onRefInput() {
  const refVal = root.querySelector("#ppRef").value.trim();
  const warn = root.querySelector("#ppDupWarn");
  warn.hidden = true;
  clearTimeout(dupCheckTimer);
  if (refVal.length < 4) return;
  dupCheckTimer = setTimeout(async () => {
    try {
      const snap = await getDocs(query(collection(db, "paymentProofs"), where("referenceNo", "==", refVal)));
      warn.hidden = snap.empty;
    } catch (err) {
      console.error(err);
    }
  }, 600);
}

async function compress(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  let quality = 0.72;
  let out = canvas.toDataURL("image/jpeg", quality);
  while (out.length > MAX_CHARS && quality > 0.3) {
    quality -= 0.1;
    out = canvas.toDataURL("image/jpeg", quality);
  }
  if (out.length > MAX_CHARS) throw new Error("That image is too large. Try a smaller screenshot.");
  return out;
}

async function onFile(e) {
  const file = e.target.files[0];
  const preview = root.querySelector("#ppPreview");
  imageData = "";
  preview.hidden = true;
  setError("");
  if (!file) return;
  if (!file.type.startsWith("image/")) {
    e.target.value = "";
    return setError("Please choose an image file.");
  }
  try {
    imageData = await compress(file);
    preview.src = imageData;
    preview.hidden = false;
  } catch (err) {
    e.target.value = "";
    setError(err.message || "Couldn't read that image.");
  }
}

async function onSubmit(e) {
  e.preventDefault();
  setError("");
  const user = auth.currentUser;
  if (!user || !current) return setError("Please sign in again.");
  const method = root.querySelector("#ppMethod").value;
  const referenceNo = root.querySelector("#ppRef").value.trim();
  const amount = current.total;
  if (referenceNo.length < 4) return setError("Enter the reference number from your receipt.");
  if (!(amount > 0)) return setError("This bill has no amount.");
  if (!imageData) return setError("Attach a screenshot of your receipt.");

  const btn = root.querySelector("#ppSubmit");
  btn.disabled = true;
  btn.textContent = "Sending…";
  try {
    const existing = await getDocs(query(collection(db, "paymentProofs"), where("userId", "==", user.uid)));
    if (existing.docs.some((d) => d.data().billId === current.id && d.data().status === "pending")) {
      throw new Error("You already sent a proof for this bill. Please wait for the admin to review it.");
    }
    await addDoc(collection(db, "paymentProofs"), {
      billId: current.id,
      userId: user.uid,
      userName: current.userName || user.displayName || user.email || "",
      method,
      referenceNo,
      amount,
      imageData,
      status: "pending",
      createdAt: serverTimestamp(),
    });
    const done = current.onDone;
    close();
    if (typeof done === "function") done();
  } catch (err) {
    console.error(err);
    setError(err.code === "permission-denied" ? "Couldn't send the proof. Make sure this bill belongs to your account." : err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Send proof";
  }
}

export function openPaymentProof({ id, total, userName, onDone }) {
  ensureUi();
  current = { id, total: Math.round(Number(total) * 100) / 100, userName, onDone };
  imageData = "";
  root.querySelector("#ppForm").reset();
  root.querySelector("#ppPreview").hidden = true;
  root.querySelector("#ppDupWarn").hidden = true;
  root.querySelector("#ppAmount").value = Number(total) > 0 ? Number(total).toFixed(2) : "";
  root.querySelector("#ppSub").textContent = `Amount payable: ₱${Number(total || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 })}. The admin will check it and mark the bill as paid.`;
  setError("");
  root.hidden = false;
}