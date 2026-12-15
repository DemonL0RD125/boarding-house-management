import { auth, db } from "../firebase-config.js";
import {
  collection, addDoc, getDocs, query, where, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

// Styled with home.css: tokens (--primary, --space-*, ...) and the .bill-modal, .bill-card,
// .bill-head, .bill-x, .field and .btn classes. Load it on any page that opens this modal.

const METHODS = ["GCash", "Maya", "Bank transfer", "Other"];
const MAX_SIDE = 900;
const MAX_CHARS = 300000;
const GCASH_QR = new URL("./gcash-qr.jpg", import.meta.url).href;

const ICON_UPLOAD = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>`;
const ICON_WARN = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>`;
const ICON_CHECK = `<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>`;

const css = `
.pp-modal { z-index: 90; }
.bill-card.pp-card {
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
  outline: none;
}
.pp-form { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.pp-form[hidden], .pp-done[hidden] { display: none; }
.pp-card .bill-head { margin: 0; padding: var(--space-5) var(--space-5) var(--space-2); }
.pp-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  gap: var(--space-5);
  padding: var(--space-2) var(--space-5) var(--space-5);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.pp-foot {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-4) var(--space-5) calc(var(--space-4) + env(safe-area-inset-bottom));
  border-top: 1px solid var(--border);
  background: var(--surface);
}

.pp-amount {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--r-md);
  background: var(--primary-soft);
}
.pp-amount span { font-size: 0.875rem; font-weight: 600; color: var(--text-soft); }
.pp-amount strong {
  font-size: 1.375rem;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--primary-hover);
  font-variant-numeric: tabular-nums;
}

.pp-step { display: flex; flex-direction: column; gap: var(--space-3); min-width: 0; }
.pp-step-title { display: flex; align-items: center; gap: var(--space-2); font-size: 0.9375rem; font-weight: 800; }
.pp-num {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border-radius: 50%;
  background: var(--primary);
  color: #fff;
  font-size: 0.75rem;
}

.pp-methods { display: grid; grid-template-columns: repeat(2, 1fr); gap: var(--space-2); border: 0; }
.pp-methods legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.pp-chip { position: relative; display: block; }
.pp-chip input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.pp-chip span {
  display: grid;
  place-items: center;
  min-height: 44px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border-strong);
  border-radius: var(--r-md);
  background: var(--surface);
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--text-soft);
  transition: background var(--fast) var(--ease), border-color var(--fast) var(--ease), color var(--fast) var(--ease);
}
.pp-chip:hover span { background: var(--surface-2); }
.pp-chip input:checked + span {
  border: 2px solid var(--primary);
  background: var(--primary-soft);
  color: var(--primary-hover);
  font-weight: 800;
}
.pp-chip input:focus-visible + span { outline: 2px solid var(--primary); outline-offset: 2px; }

.pp-howto { font-size: 0.875rem; color: var(--text-soft); }
.pp-howto[hidden], .pp-qr[hidden], .pp-warn[hidden], .pp-preview[hidden] { display: none; }

.pp-qr {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface-2);
}
.pp-qr-btn { flex-shrink: 0; padding: 0; border-radius: var(--r-sm); line-height: 0; cursor: zoom-in; }
.pp-qr-btn img { width: 132px; max-width: 100%; height: auto; border-radius: var(--r-sm); background: #fff; }
.pp-qr-side { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.pp-qr-title { font-size: 0.875rem; font-weight: 700; }
.pp-qr-hint { font-size: 0.8125rem; color: var(--text-muted); }
.pp-link {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  min-height: 44px;
  font-size: 0.875rem;
  font-weight: 700;
  color: var(--primary-hover);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.pp-qr.zoom { flex-direction: column; align-items: stretch; text-align: center; }
.pp-qr.zoom .pp-qr-btn { align-self: center; cursor: zoom-out; }
.pp-qr.zoom .pp-qr-btn img { width: min(100%, 320px); }
.pp-qr.zoom .pp-link { align-self: center; }

.pp-hint { font-size: 0.8125rem; color: var(--text-muted); }
.pp-err { font-size: 0.8125rem; font-weight: 600; color: var(--rose); }
.pp-err:empty { display: none; }
.field input[aria-invalid="true"] { border-color: var(--rose); }

.pp-warn {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--r-md);
  background: var(--amber-soft);
  color: var(--amber);
  font-size: 0.8125rem;
}
.pp-warn svg { width: 18px; height: 18px; flex-shrink: 0; margin-top: 1px; }
.pp-warn strong { display: block; }

.pp-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.pp-file {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 56px;
  padding: var(--space-3) var(--space-4);
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--r-md);
  background: var(--surface);
  font-weight: 700;
  color: var(--text-soft);
  cursor: pointer;
  transition: background var(--fast) var(--ease), border-color var(--fast) var(--ease);
}
.pp-file svg { width: 22px; height: 22px; flex-shrink: 0; color: var(--primary); }
.pp-file:hover { border-color: var(--primary); background: var(--primary-soft); }
.pp-sr:focus-visible + .pp-file { outline: 2px solid var(--primary); outline-offset: 2px; }
.pp-sr[aria-invalid="true"] + .pp-file { border-color: var(--rose); }

.pp-preview {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--r-md);
  background: var(--surface-2);
}
.pp-preview img { width: 64px; height: 64px; flex-shrink: 0; object-fit: cover; border-radius: var(--r-sm); background: #fff; }
.pp-preview-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.pp-preview-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 0.875rem; font-weight: 700; }
.pp-preview-meta { font-size: 0.8125rem; color: var(--text-muted); }

.pp-banner {
  padding: var(--space-3) var(--space-4);
  border-radius: var(--r-md);
  background: var(--rose-soft);
  color: var(--rose);
  font-size: 0.875rem;
  font-weight: 600;
}
.pp-banner:empty { display: none; }

.pp-done {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-7) var(--space-5) var(--space-5);
  text-align: center;
}
.pp-done-icon { width: 56px; height: 56px; display: grid; place-items: center; border-radius: 50%; background: var(--green-soft); color: var(--green); }
.pp-done h3 { font-size: 1.125rem; font-weight: 800; letter-spacing: -0.01em; }
.pp-done p { max-width: 34ch; font-size: 0.9375rem; color: var(--text-soft); }
.pp-done .btn { width: 100%; margin-top: var(--space-3); }

@media (max-width: 640px) {
  .bill-card.pp-card::before { margin: var(--space-2) auto 0; }
  .pp-foot { flex-direction: column-reverse; }
  .pp-foot .btn { width: 100%; }
}
`;

const peso = (n) => "₱" + Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const kb = (dataUrl) => Math.max(1, Math.round((dataUrl.length * 0.75) / 1024));

let root = null;
let current = null;
let imageData = "";
let opener = null;
let sent = false;
let dupTimer = null;
let dupSeq = 0;
let qrBroken = false;

const $ = (sel) => root.querySelector(sel);

function ensureUi() {
  if (root) return;
  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);

  root = document.createElement("div");
  root.className = "bill-modal pp-modal";
  root.hidden = true;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.setAttribute("aria-labelledby", "ppTitle");
  root.innerHTML = `
    <div class="bill-card pp-card" tabindex="-1">
      <form class="pp-form" id="ppForm" novalidate>
        <div class="bill-head">
          <h3 id="ppTitle">Send payment proof</h3>
          <button class="bill-x" type="button" data-pp-close aria-label="Close">&times;</button>
        </div>

        <div class="pp-body">
          <div class="pp-amount"><span>Amount payable</span><strong id="ppAmount"></strong></div>

          <section class="pp-step" aria-labelledby="ppStep1">
            <h4 class="pp-step-title" id="ppStep1"><span class="pp-num" aria-hidden="true">1</span>Pay your bill</h4>
            <fieldset class="pp-methods" id="ppMethods">
              <legend>Payment method</legend>
              ${METHODS.map((m, i) => `<label class="pp-chip"><input type="radio" name="ppMethod" value="${m}"${i === 0 ? " checked" : ""} /><span>${m}</span></label>`).join("")}
            </fieldset>
            <div class="pp-qr" id="ppQr" hidden>
              <button type="button" class="pp-qr-btn" id="ppQrBtn" aria-pressed="false" aria-label="Enlarge QR code">
                <img id="ppQrImg" src="${GCASH_QR}" alt="Payment QR code. Scan it with GCash or any InstaPay app." width="132" />
              </button>
              <div class="pp-qr-side">
                <p class="pp-qr-title">Scan with GCash or any InstaPay app</p>
                <p class="pp-qr-hint">Tap the code to enlarge it.</p>
                <a class="pp-link" href="${GCASH_QR}" download="gcash-qr.jpg">Save QR image</a>
              </div>
            </div>
            <p class="pp-howto" id="ppHowto" hidden></p>
          </section>

          <section class="pp-step" aria-labelledby="ppStep2">
            <h4 class="pp-step-title" id="ppStep2"><span class="pp-num" aria-hidden="true">2</span>Confirm your payment</h4>

            <label class="field">
              <span>Reference number</span>
              <input id="ppRef" maxlength="40" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="e.g. 1234 567 890123" aria-describedby="ppRefHint ppRefErr" />
              <small class="pp-hint" id="ppRefHint">Printed on your payment receipt.</small>
              <small class="pp-err" id="ppRefErr"></small>
            </label>
            <div class="pp-warn" id="ppDupWarn" role="status" hidden>
              ${ICON_WARN}
              <span><strong>This reference number was already used</strong>Check your receipt. You can still send it and the admin will review it.</span>
            </div>

            <div class="field">
              <span id="ppFileLbl">Receipt screenshot</span>
              <div class="pp-preview" id="ppPreview" hidden>
                <img id="ppPreviewImg" alt="Receipt preview" />
                <div class="pp-preview-text"><span class="pp-preview-name" id="ppPreviewName"></span><span class="pp-preview-meta" id="ppPreviewMeta"></span></div>
                <button type="button" class="btn sm" id="ppFileClear">Remove</button>
              </div>
              <input class="pp-sr" id="ppFile" type="file" accept="image/*" aria-labelledby="ppFileLbl" aria-describedby="ppFileErr" />
              <label class="pp-file" for="ppFile">${ICON_UPLOAD}<span id="ppFileText">Choose a screenshot</span></label>
              <small class="pp-err" id="ppFileErr"></small>
            </div>
          </section>

          <p class="pp-banner" id="ppError" role="alert"></p>
        </div>

        <div class="pp-foot">
          <button type="button" class="btn" data-pp-close>Cancel</button>
          <button type="submit" class="btn primary" id="ppSubmit">Send proof</button>
        </div>
      </form>

      <div class="pp-done" id="ppDone" hidden>
        <span class="pp-done-icon">${ICON_CHECK}</span>
        <h3>Proof sent</h3>
        <p>The admin will check your payment. The bill is marked as paid once it is confirmed.</p>
        <button type="button" class="btn primary" id="ppDoneBtn" data-pp-close>Done</button>
      </div>
    </div>`;
  document.body.appendChild(root);

  root.addEventListener("click", (e) => {
    if (e.target.closest("[data-pp-close]")) return close();
    // a tap outside only dismisses an untouched form, so typed data is never lost
    if (e.target === root && (sent || (!$("#ppRef").value.trim() && !imageData))) close();
  });
  root.addEventListener("keydown", onKey);
  $("#ppMethods").addEventListener("change", syncMethod);
  $("#ppQrBtn").addEventListener("click", () => {
    const zoomed = $("#ppQr").classList.toggle("zoom");
    const btn = $("#ppQrBtn");
    btn.setAttribute("aria-pressed", String(zoomed));
    btn.setAttribute("aria-label", zoomed ? "Shrink QR code" : "Enlarge QR code");
  });
  $("#ppQrImg").addEventListener("error", () => {
    qrBroken = true;
    syncMethod();
  });
  $("#ppFile").addEventListener("change", onFile);
  $("#ppFileClear").addEventListener("click", () => {
    resetFile();
    $("#ppFile").focus();
  });
  $("#ppRef").addEventListener("input", onRefInput);
  $("#ppForm").addEventListener("submit", onSubmit);
}

function onKey(e) {
  if (e.key === "Escape") {
    e.stopPropagation(); // keep the bill sheet underneath open
    return close();
  }
  if (e.key !== "Tab") return;
  const stops = [...root.querySelectorAll("button, a[href], input, textarea")]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!stops.length) return;
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === $(".pp-card"))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

const methodValue = () => $("#ppMethods input:checked").value;

function syncMethod() {
  const method = methodValue();
  const gcash = method === "GCash" && !qrBroken;
  const qr = $("#ppQr");
  qr.hidden = !gcash;
  if (!gcash) qr.classList.remove("zoom");
  const howto = $("#ppHowto");
  howto.hidden = gcash;
  howto.textContent = method === "Other"
    ? "Pay with the method you agreed on with your landlord, then add the reference number below."
    : `Pay your landlord with ${method}, then add the reference number below.`;
}

function close() {
  if (!root || root.hidden) return;
  root.hidden = true;
  current = null;
  imageData = "";
  clearTimeout(dupTimer);
  dupSeq++;
  if (opener && opener.isConnected) opener.focus();
  opener = null;
}

function fieldError(key, text) {
  $(`#pp${key}Err`).textContent = text || "";
  $(`#pp${key}`).setAttribute("aria-invalid", text ? "true" : "false");
}

function resetFile() {
  imageData = "";
  $("#ppFile").value = "";
  $("#ppPreview").hidden = true;
  $("#ppFileText").textContent = "Choose a screenshot";
  fieldError("File", "");
}

function onRefInput() {
  fieldError("Ref", "");
  const warn = $("#ppDupWarn");
  warn.hidden = true;
  clearTimeout(dupTimer);
  const refVal = $("#ppRef").value.trim();
  if (refVal.length < 4) return;
  const seq = ++dupSeq;
  dupTimer = setTimeout(async () => {
    try {
      const snap = await getDocs(query(collection(db, "paymentProofs"), where("referenceNo", "==", refVal)));
      if (seq === dupSeq) warn.hidden = snap.empty; // ignore answers for an older input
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
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; // JPEG has no alpha: transparent PNGs would turn black
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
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
  if (!file) return; // picker cancelled: keep the current image
  fieldError("File", "");
  $("#ppError").textContent = "";
  if (!file.type.startsWith("image/")) {
    e.target.value = "";
    return fieldError("File", "Please choose an image file.");
  }
  $("#ppFileText").textContent = "Reading image…";
  try {
    imageData = await compress(file);
    $("#ppPreviewImg").src = imageData;
    $("#ppPreviewName").textContent = file.name;
    $("#ppPreviewMeta").textContent = `${kb(imageData)} KB`;
    $("#ppPreview").hidden = false;
    $("#ppFileText").textContent = "Choose a different screenshot";
  } catch (err) {
    e.target.value = "";
    $("#ppFileText").textContent = imageData ? "Choose a different screenshot" : "Choose a screenshot";
    fieldError("File", err.message || "Couldn't read that image.");
  }
}

async function onSubmit(e) {
  e.preventDefault();
  $("#ppError").textContent = "";
  const job = current;
  const user = auth.currentUser;
  if (!user || !job) return ($("#ppError").textContent = "Please sign in again.");

  const referenceNo = $("#ppRef").value.trim();
  const amount = job.total;
  if (!(amount > 0)) return ($("#ppError").textContent = "This bill has no amount.");
  fieldError("Ref", referenceNo.length < 4 ? "Enter the reference number from your receipt." : "");
  fieldError("File", imageData ? "" : "Attach a screenshot of your receipt.");
  if (referenceNo.length < 4) return $("#ppRef").focus();
  if (!imageData) return $("#ppFile").focus();

  const btn = $("#ppSubmit");
  btn.disabled = true;
  btn.textContent = "Sending…";
  btn.setAttribute("aria-busy", "true");
  try {
    const existing = await getDocs(query(collection(db, "paymentProofs"), where("userId", "==", user.uid)));
    if (existing.docs.some((d) => d.data().billId === job.id && d.data().status === "pending")) {
      throw new Error("You already sent a proof for this bill. Please wait for the admin to review it.");
    }
    await addDoc(collection(db, "paymentProofs"), {
      billId: job.id,
      userId: user.uid,
      userName: job.userName || user.displayName || user.email || "",
      method: methodValue(),
      referenceNo,
      amount,
      imageData,
      status: "pending",
      createdAt: serverTimestamp(),
    });
    if (typeof job.onDone === "function") job.onDone();
    if (current === job) {
      sent = true;
      $("#ppForm").hidden = true;
      $("#ppDone").hidden = false;
      $("#ppDoneBtn").focus();
    }
  } catch (err) {
    console.error(err);
    $("#ppError").textContent = err.code === "permission-denied"
      ? "Couldn't send the proof. Make sure this bill belongs to your account."
      : err.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Send proof";
    btn.removeAttribute("aria-busy");
  }
}

export function openPaymentProof({ id, total, userName, onDone }) {
  ensureUi();
  opener = document.activeElement;
  current = { id, total: Math.round(Number(total) * 100) / 100, userName, onDone };
  sent = false;
  dupSeq++;
  $("#ppForm").reset();
  resetFile();
  fieldError("Ref", "");
  $("#ppError").textContent = "";
  $("#ppDupWarn").hidden = true;
  $("#ppForm").hidden = false;
  $("#ppDone").hidden = true;
  $("#ppAmount").textContent = peso(total);
  syncMethod();
  root.hidden = false;
  $(".pp-card").focus();
}