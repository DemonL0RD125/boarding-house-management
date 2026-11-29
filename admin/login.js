import { auth, db } from "../firebase-config.js";
import {
  onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const ADMIN_USERNAME = "admin";
const ADMIN_PASSWORD = "admin123";
const ADMIN_EMAIL = "admin@boardinghouse.local";
const DASHBOARD = "admin.html";

const $ = (id) => document.getElementById(id);
const form = $("loginForm");
const errorBox = $("loginError");
const button = $("loginBtn");
let signingIn = false;

const showError = (msg) => {
  errorBox.textContent = msg;
  errorBox.hidden = false;
};

const setBusy = (busy) => {
  button.disabled = busy;
  button.textContent = busy ? "Logging in..." : "Log in";
};

const isAdmin = async (uid) => {
  const snap = await getDoc(doc(db, "users", uid));
  return snap.exists() && snap.data().role === "admin";
};

const signInOrCreate = async () => {
  try {
    return await signInWithEmailAndPassword(auth, ADMIN_EMAIL, ADMIN_PASSWORD);
  } catch (e) {
    if (e.code === "auth/user-not-found" || e.code === "auth/invalid-credential") {
      return await createUserWithEmailAndPassword(auth, ADMIN_EMAIL, ADMIN_PASSWORD);
    }
    throw e;
  }
};

const friendlyError = (e) => {
  const map = {
    "auth/operation-not-allowed": "Email/Password sign-in is turned off. Enable it in Firebase Console > Authentication > Sign-in method.",
    "auth/email-already-in-use": "The admin account exists with a different password. Reset it in Firebase Console > Authentication.",
    "auth/network-request-failed": "No connection. Check your internet and try again.",
    "auth/too-many-requests": "Too many attempts. Wait a moment and try again.",
    "permission-denied": "Firestore rules blocked saving the admin profile. Update your security rules."
  };
  return map[e.code] || "Could not log in. Check the browser console for details.";
};

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const username = $("username").value.trim();
  const password = $("password").value;

  if (!username || !password) return showError("Enter your username and password.");
  if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) return showError("Incorrect username or password.");

  setBusy(true);
  signingIn = true;
  try {
    const cred = await signInOrCreate();
    if (!(await isAdmin(cred.user.uid))) {
      await setDoc(doc(db, "users", cred.user.uid), {
        username: ADMIN_USERNAME,
        fullName: "Administrator",
        email: ADMIN_EMAIL,
        role: "admin",
        createdAt: serverTimestamp()
      }, { merge: true });
    }
    location.href = DASHBOARD;
  } catch (err) {
    console.error(err);
    showError(friendlyError(err));
    signingIn = false;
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

onAuthStateChanged(auth, async (user) => {
  if (!user || signingIn) return;
  try {
    if (await isAdmin(user.uid)) location.href = DASHBOARD;
    else await signOut(auth);
  } catch (e) {
    console.error(e);
  }
});