import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, onSnapshot, updateDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN = "../index.html";
const OUTPUT = 400;
const $ = (id) => document.getElementById(id);
const avatar = $("avatar");
const canvas = $("crop");
const ctx = canvas.getContext("2d");
const SIZE = canvas.width;

const defaultAvatar =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#e4f3f1"/><circle cx="32" cy="25" r="11" fill="#0f766e"/><path d="M10 60c2-13 12-20 22-20s20 7 22 20z" fill="#0f766e"/></svg>`
  );

let uid = null;
let image = null;
let view = { zoom: 1, x: 0, y: 0, turn: 0 };
const pointers = new Map();

const say = (text, error = false) => {
  const box = $("msg");
  box.textContent = text;
  box.className = `msg${error ? " error" : ""}`;
  box.hidden = !text;
};

const showPhoto = (photo) => {
  avatar.src = photo || defaultAvatar;
  $("removeBtn").hidden = !photo;
};

const dimensions = () => {
  const sideways = view.turn % 180 !== 0;
  const w = sideways ? image.naturalHeight : image.naturalWidth;
  const h = sideways ? image.naturalWidth : image.naturalHeight;
  const scale = Math.max(SIZE / w, SIZE / h) * view.zoom;
  return { w: w * scale, h: h * scale, scale };
};

const limit = () => {
  const { w, h } = dimensions();
  const maxX = (w - SIZE) / 2;
  const maxY = (h - SIZE) / 2;
  view.x = Math.min(maxX, Math.max(-maxX, view.x));
  view.y = Math.min(maxY, Math.max(-maxY, view.y));
};

const paint = (target, size, mask) => {
  const ratio = size / SIZE;
  const { scale } = dimensions();
  const w = image.naturalWidth * scale * ratio;
  const h = image.naturalHeight * scale * ratio;
  target.fillStyle = "#fff";
  target.fillRect(0, 0, size, size);
  target.save();
  target.translate(size / 2 + view.x * ratio, size / 2 + view.y * ratio);
  target.rotate((view.turn * Math.PI) / 180);
  target.drawImage(image, -w / 2, -h / 2, w, h);
  target.restore();
  if (!mask) return;
  target.beginPath();
  target.rect(0, 0, size, size);
  target.arc(size / 2, size / 2, size / 2 - 4, 0, Math.PI * 2, true);
  target.fillStyle = "rgba(15, 27, 42, 0.6)";
  target.fill("evenodd");
};

const draw = () => {
  if (!image) return;
  limit();
  paint(ctx, SIZE, true);
};

const setZoom = (value) => {
  const next = Math.min(4, Math.max(1, value));
  const ratio = next / view.zoom;
  view = { ...view, zoom: next, x: view.x * ratio, y: view.y * ratio };
  $("zoom").value = next;
  draw();
};

const openEditor = (open) => {
  $("editor").hidden = !open;
  $("actions").hidden = open;
  $("changeBtn").hidden = open;
  if (!open) {
    image = null;
    pointers.clear();
    $("fileInput").value = "";
  }
};

$("changeBtn").addEventListener("click", () => $("fileInput").click());

$("fileInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (!file.type.startsWith("image/")) return say("Please choose a picture.", true);
  const url = URL.createObjectURL(file);
  const next = new Image();
  next.onload = () => {
    URL.revokeObjectURL(url);
    image = next;
    view = { zoom: 1, x: 0, y: 0, turn: 0 };
    $("zoom").value = 1;
    say("");
    openEditor(true);
    draw();
    canvas.focus();
  };
  next.onerror = () => {
    URL.revokeObjectURL(url);
    say("That picture cannot be opened. Try a JPG or PNG.", true);
  };
  next.src = url;
});

const points = () => [...pointers.values()];
const spread = () => {
  const [a, b] = points();
  return Math.hypot(a.x - b.x, a.y - b.y);
};

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
});

canvas.addEventListener("pointermove", (e) => {
  const last = pointers.get(e.pointerId);
  if (!last || !image) return;
  const before = pointers.size === 2 ? spread() : 0;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    if (before) setZoom(view.zoom * (spread() / before));
    return;
  }
  const ratio = SIZE / canvas.getBoundingClientRect().width;
  view.x += (e.clientX - last.x) * ratio;
  view.y += (e.clientY - last.y) * ratio;
  draw();
});

["pointerup", "pointercancel", "lostpointercapture"].forEach((type) =>
  canvas.addEventListener(type, (e) => pointers.delete(e.pointerId))
);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  setZoom(view.zoom * (e.deltaY < 0 ? 1.08 : 0.92));
}, { passive: false });

canvas.addEventListener("keydown", (e) => {
  const step = { ArrowLeft: [-15, 0], ArrowRight: [15, 0], ArrowUp: [0, -15], ArrowDown: [0, 15] }[e.key];
  if (!step) return;
  e.preventDefault();
  view.x += step[0];
  view.y += step[1];
  draw();
});

$("zoom").addEventListener("input", (e) => setZoom(Number(e.target.value)));

$("rotateBtn").addEventListener("click", () => {
  view = { zoom: view.zoom, x: 0, y: 0, turn: (view.turn + 90) % 360 };
  draw();
});

$("cancelBtn").addEventListener("click", () => openEditor(false));

const store = async (photo, button, done) => {
  button.disabled = true;
  say("Saving...");
  try {
    await updateDoc(doc(db, "users", uid), { photo });
    showPhoto(photo);
    openEditor(false);
    say(done);
  } catch (err) {
    console.error(err);
    say("Could not save the picture. Check your connection and try again.", true);
  }
  button.disabled = false;
};

$("saveBtn").addEventListener("click", () => {
  if (!image) return;
  const out = document.createElement("canvas");
  out.width = out.height = OUTPUT;
  paint(out.getContext("2d"), OUTPUT, false);
  store(out.toDataURL("image/jpeg", 0.85), $("saveBtn"), "Profile picture saved.");
});

$("removeBtn").addEventListener("click", () => {
  if (confirm("Remove your profile picture?")) store("", $("removeBtn"), "Profile picture removed.");
});

showPhoto("");

onAuthStateChanged(auth, (user) => {
  if (!user) return (location.href = LOGIN);
  uid = user.uid;
  $("adminEmail").textContent = user.email || "";
  onSnapshot(
    doc(db, "users", uid),
    (snap) => {
      const me = snap.data();
      if (me?.role !== "admin") return (location.href = "../user/home.html");
      $("adminName").textContent = me.fullName || user.displayName || "Admin";
      $("changeBtn").disabled = false;
      showPhoto(me.photo || "");
    },
    (err) => {
      console.error(err);
      say("Could not load your profile.", true);
    }
  );
});