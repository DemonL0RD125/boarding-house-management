import { auth } from "./firebase-config.js";
import { sendPasswordResetEmail } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";

const $ = (id) => document.getElementById(id);

const COOLDOWN_SECONDS = 60;
const STORE_KEY = "forgotCooldownUntil";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const houseImg = $("houseImg");
const hideImg = () => { houseImg.hidden = true; };
houseImg.addEventListener("error", hideImg);
if (houseImg.complete && houseImg.naturalWidth === 0) hideImg();

const errors = {
  "auth/invalid-email": "Enter a valid email address.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "auth/user-disabled": "This account has been disabled. Contact your landlord."
};

const say = (text, ok = false) => {
  const box = $("msg");
  box.textContent = text;
  box.className = "login-msg" + (ok ? " ok" : "");
  box.hidden = false;
};

const readUntil = () => {
  try {
    return Number(localStorage.getItem(STORE_KEY)) || 0;
  } catch {
    return 0;
  }
};

const writeUntil = (ms) => {
  try {
    localStorage.setItem(STORE_KEY, String(ms));
  } catch {
    return;
  }
};

let timer = null;

const setIdle = () => {
  $("sendBtn").disabled = false;
  $("sendText").textContent = "Send reset link";
};

const tick = () => {
  const left = Math.ceil((readUntil() - Date.now()) / 1000);
  if (left <= 0) {
    clearInterval(timer);
    timer = null;
    setIdle();
    return;
  }
  $("sendBtn").disabled = true;
  $("sendText").textContent = `Resend in ${left}s`;
};

const startCooldown = () => {
  writeUntil(Date.now() + COOLDOWN_SECONDS * 1000);
  if (timer) clearInterval(timer);
  tick();
  timer = setInterval(tick, 1000);
};

const prefill = new URLSearchParams(location.search).get("email");
if (prefill) $("email").value = prefill.trim();

if (readUntil() > Date.now()) {
  tick();
  timer = setInterval(tick, 1000);
}

$("forgotForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (readUntil() > Date.now()) return;
  $("msg").hidden = true;
  const email = $("email").value.trim();
  if (!email) return say("Enter your email address.");
  if (!EMAIL_PATTERN.test(email)) return say(errors["auth/invalid-email"]);

  const btn = $("sendBtn");
  btn.disabled = true;
  btn.setAttribute("aria-busy", "true");
  $("sendText").textContent = "Sending";
  try {
    await sendPasswordResetEmail(auth, email);
    say(`If an account exists for ${email}, a reset link is on its way. Check your inbox and spam folder.`, true);
    startCooldown();
  } catch (err) {
    if (err.code === "auth/user-not-found") {
      say(`If an account exists for ${email}, a reset link is on its way. Check your inbox and spam folder.`, true);
      startCooldown();
    } else {
      say(errors[err.code] || "Could not send the reset email. Try again.");
      setIdle();
    }
  } finally {
    btn.removeAttribute("aria-busy");
  }
});