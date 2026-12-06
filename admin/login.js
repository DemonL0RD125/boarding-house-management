import { auth, db } from "../firebase-config.js";
import { signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { createLockout } from "../lockout.js";

const ADMIN_EMAIL = "admin@gmail.com";
const DASHBOARD = "admin.html";

const $ = (id) => document.getElementById(id);
const form = $("loginForm");
const errorBox = $("loginError");
const button = $("loginBtn");

const showError = (msg) => {
  errorBox.textContent = msg;
  errorBox.hidden = false;
};

const lock = createLockout({
  key: "loginLock:admin",
  box: $("lockBox"),
  timer: $("lockTimer"),
  onLock: () => {
    errorBox.hidden = true;
    $("password").disabled = true;
    button.disabled = true;
  },
  onUnlock: () => {
    $("password").disabled = false;
    button.disabled = false;
  }
});

const WRONG = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "not-admin"];

const setBusy = (busy) => {
  button.disabled = busy || lock.isLocked();
  button.textContent = busy ? "Logging in..." : "Log in";
};

const toEmail = (value) => (value.includes("@") ? value : value.toLowerCase() === "admin" ? ADMIN_EMAIL : value);

const friendlyError = (e) => {
  const map = {
    "not-admin": "This account is not an admin. In Firestore, the users document ID must match this account's User UID in Authentication, and its role must be admin.",
    "auth/invalid-credential": "Incorrect username or password.",
    "auth/invalid-email": "Enter your admin username or email address.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/operation-not-allowed": "Email/Password sign-in is turned off. Enable it in Firebase Console > Authentication > Sign-in method.",
    "auth/network-request-failed": "No connection. Check your internet and try again.",
    "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
    "permission-denied": "Firestore rules blocked the check. Publish the latest security rules."
  };
  return map[e.code] || "Could not log in. Check the browser console for details.";
};

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (lock.isLocked()) return;
  errorBox.hidden = true;
  const username = $("username").value.trim();
  const password = $("password").value;

  if (!username || !password) return showError("Enter your username and password.");

  setBusy(true);
  try {
    const cred = await signInWithEmailAndPassword(auth, toEmail(username), password);
    const snap = await getDoc(doc(db, "users", cred.user.uid));
    if (!snap.exists() || snap.data().role !== "admin") {
      await signOut(auth);
      throw { code: "not-admin" };
    }
    lock.reset();
    location.href = DASHBOARD;
  } catch (err) {
    console.error(err);
    const text = friendlyError(err);
    if (WRONG.includes(err.code)) {
      const left = lock.fail();
      if (left > 0) showError(`${text} ${left} attempt${left === 1 ? "" : "s"} left.`);
    } else {
      showError(text);
    }
    setBusy(false);
  }
});

$("pwToggle").addEventListener("click", () => {
  const input = $("password");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  $("pwToggle").textContent = show ? "Hide" : "Show";
  $("pwToggle").setAttribute("aria-label", show ? "Hide password" : "Show password");
});