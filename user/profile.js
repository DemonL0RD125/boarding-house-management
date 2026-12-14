import { auth, db } from "../firebase-config.js";
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { doc, getDoc, updateDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const LOGIN = "../index.html";
const SIZE = 280;
const OUT = 256;
const $ = (id) => document.getElementById(id);

const defaultAvatar =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eef0ff"/><circle cx="32" cy="25" r="11" fill="#818cf8"/><path d="M10 60c2-13 12-20 22-20s20 7 22 20z" fill="#818cf8"/></svg>`
  );

let uid = null;
let profile = {};

const toast = (msg, error = false) => {
  const t = $("toast");
  t.textContent = msg;
  t.className = "toast show" + (error ? " error" : "");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.remove("show"), 2800);
};

const say = (text, ok = false) => {
  const box = $("msg");
  box.textContent = text;
  box.className = "login-msg" + (ok ? " ok" : "");
  box.hidden = false;
};

const join = (parts, sep) => parts.map((p) => (p || "").trim()).filter(Boolean).join(sep);

const nameOf = (p) => p.fullName || join([p.firstName, p.middleName, p.lastName], " ");
const addressOf = (p) => p.address || join([p.street, p.brgy, p.city], ", ");

const show = (id, value) => {
  const el = $(id);
  el.textContent = value || "Not set";
  el.classList.toggle("empty", !value);
};

const paint = () => {
  const name = nameOf(profile);
  show("fullName", name);
  show("mobile", profile.mobile);
  show("address", addressOf(profile));
  $("displayName").textContent = name || "Your name";
  $("displayEmail").textContent = auth.currentUser?.email || "";
  $("avatarImg").src = profile.photo || defaultAvatar;
};

const savePhoto = async (photo) => {
  try {
    await updateDoc(doc(db, "users", uid), { photo, updatedAt: serverTimestamp() });
    profile.photo = photo;
    paint();
    toast(photo ? "Profile picture updated" : "Profile picture removed");
  } catch (err) {
    console.error(err);
    toast("Could not save your picture. Try again.", true);
  }
};

const canvas = $("cropCanvas");
const ctx = canvas.getContext("2d");
const crop = { img: null, base: 1, zoom: 1, x: 0, y: 0, drag: null };

const clamp = () => {
  const s = crop.base * crop.zoom;
  const w = crop.img.width * s;
  const h = crop.img.height * s;
  crop.x = Math.min(0, Math.max(SIZE - w, crop.x));
  crop.y = Math.min(0, Math.max(SIZE - h, crop.y));
};

const draw = (target = ctx, size = SIZE) => {
  const k = size / SIZE;
  const s = crop.base * crop.zoom * k;
  target.fillStyle = "#fff";
  target.fillRect(0, 0, size, size);
  target.drawImage(crop.img, crop.x * k, crop.y * k, crop.img.width * s, crop.img.height * s);
};

const setZoom = (z) => {
  const oldS = crop.base * crop.zoom;
  const cx = (SIZE / 2 - crop.x) / oldS;
  const cy = (SIZE / 2 - crop.y) / oldS;
  crop.zoom = z;
  const s = crop.base * z;
  crop.x = SIZE / 2 - cx * s;
  crop.y = SIZE / 2 - cy * s;
  clamp();
  draw();
};

$("avatarBtn").addEventListener("click", () => $("fileInput").click());

$("fileInput").addEventListener("change", (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (!file.type.startsWith("image/")) return toast("Choose an image file.", true);
  if (file.size > 10 * 1024 * 1024) return toast("Image is too large. Choose one under 10 MB.", true);
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    crop.img = img;
    crop.base = Math.max(SIZE / img.width, SIZE / img.height);
    crop.zoom = 1;
    crop.x = (SIZE - img.width * crop.base) / 2;
    crop.y = (SIZE - img.height * crop.base) / 2;
    $("zoom").value = 1;
    draw();
    $("cropModal").hidden = false;
    $("cropSave").focus();
  };
  img.onerror = () => toast("Could not open that image.", true);
  img.src = url;
});

const point = (e) => {
  const r = canvas.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * SIZE, y: ((e.clientY - r.top) / r.height) * SIZE };
};

canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  canvas.classList.add("drag");
  const p = point(e);
  crop.drag = { x: p.x - crop.x, y: p.y - crop.y };
});

canvas.addEventListener("pointermove", (e) => {
  if (!crop.drag) return;
  const p = point(e);
  crop.x = p.x - crop.drag.x;
  crop.y = p.y - crop.drag.y;
  clamp();
  draw();
});

["pointerup", "pointercancel"].forEach((t) =>
  canvas.addEventListener(t, () => {
    crop.drag = null;
    canvas.classList.remove("drag");
  })
);

$("zoom").addEventListener("input", (e) => setZoom(Number(e.target.value)));

const closeCrop = () => {
  $("cropModal").hidden = true;
  crop.img = null;
};

$("cropCancel").addEventListener("click", closeCrop);
document.addEventListener("keydown", (e) => e.key === "Escape" && !$("cropModal").hidden && closeCrop());

$("cropSave").addEventListener("click", async () => {
  const out = document.createElement("canvas");
  out.width = out.height = OUT;
  const k = OUT / SIZE;
  const s = crop.base * crop.zoom * k;
  const c = out.getContext("2d");
  c.fillStyle = "#fff";
  c.fillRect(0, 0, OUT, OUT);
  c.drawImage(crop.img, crop.x * k, crop.y * k, crop.img.width * s, crop.img.height * s);
  const dataUrl = out.toDataURL("image/jpeg", 0.85);
  closeCrop();
  await savePhoto(dataUrl);
});

onAuthStateChanged(auth, async (user) => {
  if (!user) return (location.href = LOGIN);
  uid = user.uid;
  try {
    const snap = await getDoc(doc(db, "users", uid));
    profile = snap.exists() ? snap.data() : {};
    paint();
  } catch (err) {
    console.error(err);
    say(`Could not load your profile (${err.code || err.message}). Refresh the page.`);
  }
});