import { auth, db } from "./firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "admin/index.html";
const EXPIRE_SECONDS = 30;
const WARN_AT = 10;
const LOW_AT = 5;
const GATE = doc(db, "gate", "current");
const $ = (id) => document.getElementById(id);

const STATUS = {
  idle: "Checking",
  ready: "Ready",
  live: "Live",
  expired: "Expired",
  error: "Error",
};

let expiresAt = 0;
let ticking = 0;
let busy = false;

const makeCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

const setStatus = (state) => {
  $("gateStatus").dataset.state = state;
  $("gateStatusText").textContent = STATUS[state];
};

const setMessage = (text, isError = false) => {
  $("qrImg").hidden = true;
  $("qrEmpty").hidden = false;
  $("qrMsg").className = "qr-msg" + (isError ? " error" : "");
  $("qrMsg").textContent = text;
  if (isError) setStatus("error");
};

const setTimer = (left, text) => {
  $("timerFill").style.width = `${(left / EXPIRE_SECONDS) * 100}%`;
  $("timerText").textContent = text;
  $("timer").dataset.level = left <= 0 ? "" : left <= LOW_AT ? "low" : left <= WARN_AT ? "warn" : "";
};

const stopTimer = () => {
  clearInterval(ticking);
  ticking = 0;
};

const goLogin = (reason) => {
  const target = new URL(LOGIN_PAGE, location.href).href;
  console.warn(`[gate] ${reason} -> ${target}`);
  setMessage(`${reason} Taking you to ${target}`, true);
  setTimeout(() => (location.href = LOGIN_PAGE), 4000);
};

const draw = (code) => {
  const url = new URL("user/scan.html", location.href);
  url.searchParams.set("c", code);
  const qr = qrcode(0, "M");
  qr.addData(url.href);
  qr.make();
  $("qrImg").src = qr.createDataURL(8, 2);
  $("qrImg").hidden = false;
  $("qrEmpty").hidden = true;
  setStatus("live");
};

const expire = () => {
  stopTimer();
  expiresAt = 0;
  $("qrImg").removeAttribute("src");
  setMessage("This code has expired. Press Generate QR for a new one.");
  setTimer(0, "Expired");
  setStatus("expired");
};

const tick = () => {
  const left = Math.max(0, (expiresAt - Date.now()) / 1000);
  if (left <= 0) return expire();
  setTimer(left, `Expires in ${Math.ceil(left)}s`);
};

const generate = async () => {
  if (busy) return;
  busy = true;
  $("genBtn").disabled = true;
  $("genLabel").textContent = "Generating...";
  const code = makeCode();
  const startedAt = Date.now();
  try {
    await setDoc(GATE, { code, prev: "", updatedAt: serverTimestamp() });
    stopTimer();
    draw(code);
    expiresAt = startedAt + EXPIRE_SECONDS * 1000;
    tick();
    if (expiresAt > Date.now()) ticking = setInterval(tick, 250);
  } catch (err) {
    console.error(err);
    stopTimer();
    setTimer(0, "No active code");
    setMessage(
      err.code === "permission-denied"
        ? "Firestore rules blocked writing the gate code. Sign in as an admin and publish the latest rules."
        : "Could not generate a code. Check your connection and try again.",
      true
    );
  } finally {
    $("genLabel").textContent = "Generate QR";
    $("genBtn").disabled = false;
    busy = false;
  }
};

const start = () => {
  if (typeof qrcode === "undefined") return setMessage("The QR library could not load. Check your internet connection.", true);
  $("genBtn").addEventListener("click", generate);
  $("genBtn").disabled = false;
  setMessage("Press Generate QR to create a code.");
  setStatus("ready");
};

onAuthStateChanged(auth, async (user) => {
  if (!user) return goLogin(`You're not signed in on ${location.origin} (each address keeps its own login).`);
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().role !== "admin") {
      return setMessage(`The gate QR is for admins only. You're signed in as ${user.email}.`, true);
    }
    start();
  } catch (err) {
    console.error(err);
    setMessage(
      err.code === "permission-denied"
        ? "Firestore rules blocked reading your users document."
        : `Could not verify your account: ${err.code || err.message}`,
      true
    );
  }
});