import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  collection, query, where, getDocs, getDoc, addDoc, updateDoc, doc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const $ = (id) => document.getElementById(id);
const CODE_RE = /^[a-f0-9]{24}$/;
const urlCode = new URLSearchParams(location.search).get("c") || "";

const ICONS = {
  in: '<path d="M5 12.5l4.5 4.5L19 7.5" />',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" /><path d="M16 17l5-5-5-5" /><path d="M21 12H9" />',
  err: '<circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" />'
};

const STATUS = {
  load: ["checking", "Checking"],
  in: ["success", "Timed in"],
  out: ["success", "Timed out"],
  err: ["error", "Error"],
  scanning: ["scanning", "Scanning"]
};

let stream = null;
let timer = 0;

const setStatus = (kind) => {
  const [state, label] = STATUS[kind];
  $("scanStatus").dataset.state = state;
  $("scanStatusText").textContent = label;
};

const stopCamera = () => {
  clearTimeout(timer);
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = null;
  $("video").srcObject = null;
};

const show = (kind, title, text) => {
  stopCamera();
  $("cam").hidden = true;
  $("icon").hidden = false;
  $("icon").className = `scan-icon ${kind}`;
  $("icon").innerHTML = kind === "load"
    ? '<span class="spinner"></span>'
    : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[kind]}</svg>`;
  $("title").textContent = title;
  $("text").textContent = text;
  $("actions").hidden = kind === "load";
  $("retryBtn").hidden = kind !== "err";
  setStatus(kind);
};

const clock = () => new Date().toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

const record = async (user, code) => {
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

const submit = async (user, code) => {
  show("load", "Checking your scan...", "Please wait a moment.");
  try {
    await record(user, code);
  } catch (err) {
    console.error(err);
    show("err", err.code === "permission-denied" ? "Code expired" : "Something went wrong",
      err.code === "permission-denied" ? "This QR code is no longer valid. Scan the code at the gate again." : "Check your connection and scan again.");
  }
};

const codeFrom = (text) => {
  try {
    const c = new URL(text).searchParams.get("c") || "";
    return CODE_RE.test(c) ? c : "";
  } catch {
    return "";
  }
};

const makeReader = () => {
  let detector = null;
  if ("BarcodeDetector" in window) {
    try {
      detector = new BarcodeDetector({ formats: ["qr_code"] });
    } catch {
      detector = null;
    }
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  return async (video) => {
    if (detector) {
      const found = await detector.detect(video);
      return found[0]?.rawValue || "";
    }
    if (typeof jsQR === "undefined") return "";
    const w = Math.min(640, video.videoWidth);
    const h = Math.round((video.videoHeight / video.videoWidth) * w);
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const hit = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
    return hit?.data || "";
  };
};

const startScanner = async (user) => {
  if (!navigator.mediaDevices?.getUserMedia) {
    return show("err", "Camera not available", "Open this page over https in a browser that allows camera access, or scan the gate QR with your phone's camera app.");
  }
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
  } catch (err) {
    console.error(err);
    return show("err", "Camera blocked", "Allow camera access for this site, then reload the page. You can also scan the gate QR with your phone's camera app.");
  }

  $("icon").hidden = true;
  $("cam").hidden = false;
  $("title").textContent = "Scan the gate QR";
  $("text").textContent = "Point your camera at the QR code shown at the gate.";
  $("actions").hidden = false;
  $("retryBtn").hidden = true;
  setStatus("scanning");

  const video = $("video");
  video.srcObject = stream;
  await video.play().catch(() => {});
  const read = makeReader();

  const loop = async () => {
    if (!stream) return;
    if (video.readyState >= 2 && video.videoWidth) {
      try {
        const text = await read(video);
        const code = text ? codeFrom(text) : "";
        if (code) return submit(user, code);
        if (text) $("text").textContent = "That isn't the gate QR code. Try again.";
      } catch (err) {
        console.error(err);
      }
    }
    timer = setTimeout(loop, 150);
  };
  loop();
};

onAuthStateChanged(auth, (user) => {
  if (!user) {
    if (urlCode) sessionStorage.setItem("pendingScan", urlCode);
    return (location.href = "index.html");
  }
  if (urlCode) return submit(user, urlCode);
  startScanner(user);
});