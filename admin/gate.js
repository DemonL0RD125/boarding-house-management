import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, onSnapshot, runTransaction, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN_PAGE = "login.html";
const ROTATE_SECONDS = 30;
const GATE = doc(db, "gate", "current");
const $ = (id) => document.getElementById(id);

let shown = "";    
let updatedMs = 0;  
let busy = false;
let lastTry = 0;

const makeCode = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");

const fail = (text) => {
  $("qrImg").hidden = true;
  $("qrMsg").hidden = false;
  $("qrMsg").className = "qr-msg error";
  $("qrMsg").textContent = text;
};

const goLogin = (reason) => {
  const target = new URL(LOGIN_PAGE, location.href).href;
  console.warn("[gate] " + reason + " -> " + target);
  fail(reason + " Taking you to " + target);
  setTimeout(() => (location.href = LOGIN_PAGE), 4000);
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

const rotate = async () => {
  if (busy || Date.now() - lastTry < 4000) return;
  busy = true;
  lastTry = Date.now();
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(GATE);
      const cur = snap.exists() ? snap.data() : {};
      const age = cur.updatedAt?.toMillis ? Date.now() - cur.updatedAt.toMillis() : Infinity;
      if (age < (ROTATE_SECONDS - 2) * 1000) return; // someone else just rotated
      tx.set(GATE, { code: makeCode(), prev: cur.code || "", updatedAt: serverTimestamp() });
    });
  } catch (err) {
    
    console.warn("[gate] rotate skipped:", err.code || err.message);
  }
  busy = false;
};

const tick = () => {
  if (!updatedMs) return;
  const left = Math.max(0, ROTATE_SECONDS - (Date.now() - updatedMs) / 1000);
  $("timerFill").style.width = `${(left / ROTATE_SECONDS) * 100}%`;
  $("timerText").textContent = `New code in ${Math.ceil(left)}s`;
  if (left <= 0) rotate();
};

const start = () => {
  if (typeof qrcode === "undefined") return fail("The QR library could not load. Check your internet connection.");
  onSnapshot(
    GATE,
    (snap) => {
      if (!snap.exists()) return rotate();
      const d = snap.data({ serverTimestamps: "estimate" });
      updatedMs = d.updatedAt.toMillis();
      if (d.code !== shown) {
        shown = d.code;
        draw(d.code);
      }
    },
    (err) => {
      console.error(err);
      fail(err.code === "permission-denied"
        ? "Firestore rules blocked reading the gate code. Publish the latest rules."
        : "Could not load the gate code: " + (err.code || err.message));
    }
  );
  setInterval(tick, 250);
};

onAuthStateChanged(auth, async (user) => {
  if (!user) return goLogin("You're not signed in on " + location.origin + " (each address keeps its own login).");
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists() || snap.data().role !== "admin") return fail("The gate QR is for admins only. You're signed in as " + user.email + ".");
    start();
  } catch (err) {
    console.error(err);
    fail(err.code === "permission-denied"
      ? "Firestore rules blocked reading your users document."
      : "Could not verify your account: " + (err.code || err.message));
  }
});