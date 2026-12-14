import { auth, db } from "./firebase-config.js";
import {
  onAuthStateChanged, signInWithEmailAndPassword, sendPasswordResetEmail, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { createLockout } from "./lockout.js";

const HOME = "user/home.html";
const $ = (id) => document.getElementById(id);

// Hide a missing photo so the teal fallback shows instead of broken-image chrome.
const houseImg = $("houseImg");
const hideImg = () => { houseImg.hidden = true; };
houseImg.addEventListener("error", hideImg);
if (houseImg.complete && houseImg.naturalWidth === 0) hideImg();

const lock = createLockout({
  key: "loginLock:user",
  box: $("lockBox"),
  timer: $("lockTimer"),
  onLock: () => {
    $("msg").hidden = true;
    $("password").disabled = true;
    $("loginBtn").disabled = true;
  },
  onUnlock: () => {
    $("password").disabled = false;
    $("loginBtn").disabled = false;
  }
});

const WRONG = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "admin"];

const say = (text, ok = false) => {
  const box = $("msg");
  box.textContent = text;
  box.className = "login-msg" + (ok ? " ok" : "");
  box.hidden = false;
};

const errors = {
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/user-disabled": "This account has been disabled. Contact your landlord.",
  "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
  "auth/network-request-failed": "No connection. Check your internet and try again."
};

const isAdmin = async (uid) => {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() && snap.data().role === "admin";
};

document.querySelectorAll("[data-toggle]").forEach((b) =>
  b.addEventListener("click", () => {
    const input = $(b.dataset.toggle);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    b.textContent = show ? "Hide" : "Show";
    b.setAttribute("aria-pressed", String(show));
  })
);

$("loginForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (lock.isLocked()) return;
  $("msg").hidden = true;
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email || !password) return say("Enter your email and password.");
  $("loginBtn").disabled = true;
  $("loginBtn").setAttribute("aria-busy", "true");
  try {
    const cred = await signInWithEmailAndPassword(auth, email, password);
    if (await isAdmin(cred.user.uid)) {
      await signOut(auth);
      throw { code: "admin" };
    }
    lock.reset();
    location.href = HOME;
  } catch (err) {
    const text = err.code === "admin" ? "This is an admin account. Use the admin login page." : errors[err.code] || "Could not log in. Try again.";
    if (WRONG.includes(err.code)) {
      const left = lock.fail();
      if (left > 0) say(`${text} ${left} attempt${left === 1 ? "" : "s"} left.`);
    } else {
      say(text);
    }
      $("loginBtn").removeAttribute("aria-busy");
    $("loginBtn").disabled = lock.isLocked();
  }
});

$("forgotBtn").addEventListener("click", async () => {
  const email = $("email").value.trim();
  if (!email) return say("Enter your email above, then click Forgot password.");
  try {
    await sendPasswordResetEmail(auth, email);
    say("If an account exists for that email, a reset link is on its way.", true);
  } catch (err) {
    say(errors[err.code] || "Could not send the reset email. Try again.");
  }
});