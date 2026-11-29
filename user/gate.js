import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "login.html";
const ROTATE_SECONDS = 30;
const $ = (id) => document.getElementById(id);

let current = "";
let startedAt = 0;
let busy = false;

const makeCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

const fail = (text) => {
  $("qrImg").hidden = true;
  $("qrMsg").hidden = false;
  $("qrMsg").className = "qr-msg error";
  $("qrMsg").textContent = text;
};

const draw = (code) => {
  const url = new URL("../user/scan.html", location.href);
  url.searchParams.set("c", code);
  const qr = qrcode(0, "M");
  qr.addData(url.href);
  qr.make();
  $("qrImg").src = qr.createDataURL(8, 2);
  $("qrImg").hidden = false;
  $("qrMsg").hidden = true;
};

const publish = async () => {
  if (busy) return;
  busy = true;
  const code = makeCode();
  try {
    await setDoc(doc(db, "gate", "current"), { code, prev: current, updatedAt: serverTimestamp() });
    current = code;
    startedAt = Date.now();
    draw(code);
  } catch (err) {
    console.error(err);
    fail("Could not update the gate code. Check your connection. Retrying...");
    startedAt = Date.now() - (ROTATE_SECONDS - 5) * 1000;
  }
  busy = false;
};

const tick = () => {
  const left = Math.max(0, ROTATE_SECONDS - (Date.now() - startedAt) / 1000);
  $("timerFill").style.width = `${(left / ROTATE_SECONDS) * 100}%`;
  $("timerText").textContent = `New code in ${Math.ceil(left)}s`;
  if (left <= 0) publish();
};

const start = () => {
  if (typeof qrcode === "undefined") return fail("The QR library could not load. Check your internet connection.");
  publish();
  setInterval(tick, 250);
};

onAuthStateChanged(auth, async (user) => {
  if (!user) return (location.href = LOGIN_PAGE);
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().role !== "admin") return (location.href = LOGIN_PAGE);
    start();
  } catch (err) {
    console.error(err);
    location.href = LOGIN_PAGE;
  }
});