import { auth, db } from "./firebase-config.js";
import { createUserWithEmailAndPassword, updateProfile } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const KEY = "signupStep1";
const $ = (id) => document.getElementById(id);

let step1 = null;
try {
  step1 = JSON.parse(sessionStorage.getItem(KEY) || "null");
} catch (e) {
  step1 = null;
}
if (!step1) location.replace("signup.html");

const say = (text) => {
  const box = $("msg");
  box.textContent = text;
  box.className = "login-msg";
  box.hidden = false;
};

const errors = {
  "auth/email-already-in-use": "An account with this email already exists. Try logging in instead.",
  "auth/invalid-email": "Enter a valid email address.",
  "auth/weak-password": "Choose a stronger password with at least 8 characters.",
  "auth/operation-not-allowed": "Sign-up is currently disabled. Contact your landlord.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "permission-denied": "Your account was created but your profile could not be saved. Contact your landlord."
};

document.querySelectorAll("[data-toggle]").forEach((b) =>
  b.addEventListener("click", () => {
    const input = $(b.dataset.toggle);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    b.textContent = show ? "Hide" : "Show";
  })
);

$("signupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("msg").hidden = true;
  const email = $("email").value.trim();
  const password = $("password").value;
  if (!email) return say("Enter your email address.");
  if (password.length < 8) return say("Your password must be at least 8 characters.");
  if (password !== $("confirm").value) return say("Passwords do not match.");

  $("submitBtn").disabled = true;
  $("submitBtn").textContent = "Creating account...";
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    const fullName = [step1.firstName, step1.middleName, step1.lastName].filter(Boolean).join(" ");
    await updateProfile(cred.user, { displayName: fullName });
    await setDoc(doc(db, "users", cred.user.uid), {
      ...step1,
      fullName,
      email,
      role: "tenant",
      createdAt: serverTimestamp()
    });
    sessionStorage.removeItem(KEY);
    location.href = "user/home.html";
  } catch (err) {
    console.error(err);
    say(errors[err.code] || "Could not create your account. Try again.");
    $("submitBtn").disabled = false;
    $("submitBtn").textContent = "Sign up";
  }
});