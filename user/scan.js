import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, query, where, getDocs, getDoc, addDoc, updateDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const code = new URLSearchParams(location.search).get("c") || "";

const ICONS = {
  in: '<path d="M5 12.5l4.5 4.5L19 7.5" />',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />',
  err: '<circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" />'
};

const show = (kind, title, text) => {
  $("icon").className = `scan-icon ${kind}`;
  $("icon").innerHTML = kind === "load"
    ? '<span class="spinner"></span>'
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind]}</svg>`;
  $("title").textContent = title;
  $("text").textContent = text;
  $("actions").hidden = kind === "load";
};

const clock = () => new Date().toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

const record = async (user) => {
  const profile = await getDoc(doc(db, "users", user.uid));
  const data = profile.exists() ? profile.data() : {};
  if (data.role === "admin") return show("err", "Admins can't scan", "Use a tenant account to time in or out.");
  const name = data.firstName || data.fullName || "there";

  const snap = await getDocs(query(collection(db, "timelogs"), where("userId", "==", user.uid)));
  const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.timeIn?.seconds || 0) - (a.timeIn?.seconds || 0));
  const last = logs[0];

  if (last && !last.timeOut) {
    if (last.code === code) return show("in", "Already timed in", "This scan was already recorded. Scan the code again when you want to go out.");
    await updateDoc(doc(db, "timelogs", last.id), { timeOut: serverTimestamp(), status: "out", outCode: code });
    return show("out", "Timed out", `Goodbye, ${name}. Time out recorded at ${clock()}. The gate is opening.`);
  }

  if (last && last.outCode === code) return show("out", "Already timed out", "This scan was already recorded. Scan the code again when you come back.");
  await addDoc(collection(db, "timelogs"), { userId: user.uid, timeIn: serverTimestamp(), timeOut: null, status: "in", code });
  show("in", "Timed in", `Welcome, ${name}. Time in recorded at ${clock()}. The gate is opening.`);
};

onAuthStateChanged(auth, async (user) => {
  if (!code) return show("err", "No QR code found", "Scan the QR code at the gate with your phone camera.");
  if (!user) {
    sessionStorage.setItem("pendingScan", code);
    return (location.href = "login.html");
  }
  try {
    await record(user);
  } catch (err) {
    console.error(err);
    show("err", err.code === "permission-denied" ? "Code expired" : "Something went wrong",
      err.code === "permission-denied" ? "This QR code is no longer valid. Scan the code at the gate again." : "Check your connection and scan again.");
  }
});