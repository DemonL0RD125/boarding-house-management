const KEY = "signupStep1";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DOW = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const $ = (id) => document.getElementById(id);
const today = new Date();
today.setHours(0, 0, 0, 0);

let birth = "";
let view = { y: today.getFullYear() - 18, m: today.getMonth() };

const pad = (n) => String(n).padStart(2, "0");
const iso = (y, m, d) => `${y}-${pad(m + 1)}-${pad(d)}`;

const calcAge = (y, m, d) => {
  let age = today.getFullYear() - y;
  if (today.getMonth() < m || (today.getMonth() === m && today.getDate() < d)) age--;
  return age;
};

const say = (text) => {
  const box = $("msg");
  box.textContent = text;
  box.className = "login-msg";
  box.hidden = false;
  box.scrollIntoView({ behavior: "smooth", block: "nearest" });
};

const setBirth = (value) => {
  const [y, m, d] = value.split("-").map(Number);
  birth = value;
  $("dateBtn").textContent = `${MONTHS[m - 1]} ${d}, ${y}`;
  $("dateBtn").classList.add("filled");
  $("age").value = calcAge(y, m - 1, d);
};

const closeCal = () => {
  $("calendar").hidden = true;
  $("dateBtn").setAttribute("aria-expanded", "false");
};

const renderCal = () => {
  const { y, m } = view;
  const first = new Date(y, m, 1).getDay();
  const days = new Date(y, m + 1, 0).getDate();
  const years = [];
  for (let i = today.getFullYear(); i >= today.getFullYear() - 100; i--) years.push(i);
  const atMin = y === today.getFullYear() - 100 && m === 0;
  const atMax = y === today.getFullYear() && m === today.getMonth();
  let cells = DOW.map((d) => `<span class="cal-dow">${d}</span>`).join("") + '<span></span>'.repeat(first);
  for (let d = 1; d <= days; d++) {
    const value = iso(y, m, d);
    const future = new Date(y, m, d) > today;
    cells += `<button class="cal-day${value === birth ? " sel" : ""}" data-day="${d}" type="button"${future ? " disabled" : ""}>${d}</button>`;
  }
  $("calendar").innerHTML = `<div class="cal-head">
    <button class="cal-nav" data-nav="-1" type="button" aria-label="Previous month"${atMin ? " disabled" : ""}>&lsaquo;</button>
    <select id="calMonth" aria-label="Month">${MONTHS.map((n, i) => `<option value="${i}"${i === m ? " selected" : ""}${y === today.getFullYear() && i > today.getMonth() ? " disabled" : ""}>${n}</option>`).join("")}</select>
    <select id="calYear" aria-label="Year">${years.map((n) => `<option${n === y ? " selected" : ""}>${n}</option>`).join("")}</select>
    <button class="cal-nav" data-nav="1" type="button" aria-label="Next month"${atMax ? " disabled" : ""}>&rsaquo;</button>
  </div><div class="cal-grid">${cells}</div>`;
};

const clampView = () => {
  if (view.y === today.getFullYear() && view.m > today.getMonth()) view.m = today.getMonth();
};

$("dateBtn").addEventListener("click", () => {
  const open = $("calendar").hidden;
  if (open) {
    if (birth) {
      const [y, m] = birth.split("-").map(Number);
      view = { y, m: m - 1 };
    }
    renderCal();
  }
  $("calendar").hidden = !open;
  $("dateBtn").setAttribute("aria-expanded", String(open));
});

$("calendar").addEventListener("click", (e) => {
  const nav = e.target.closest("[data-nav]");
  const day = e.target.closest("[data-day]");
  if (nav) {
    view.m += Number(nav.dataset.nav);
    if (view.m < 0) { view.m = 11; view.y--; }
    if (view.m > 11) { view.m = 0; view.y++; }
    renderCal();
  }
  if (day) {
    setBirth(iso(view.y, view.m, Number(day.dataset.day)));
    closeCal();
    $("dateBtn").focus();
  }
});

$("calendar").addEventListener("change", (e) => {
  if (e.target.id === "calMonth") view.m = Number(e.target.value);
  if (e.target.id === "calYear") view.y = Number(e.target.value);
  clampView();
  renderCal();
});

document.addEventListener("click", (e) => {
  if (!$("calendar").hidden && !e.target.closest(".cal-field")) closeCal();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("calendar").hidden) {
    closeCal();
    $("dateBtn").focus();
  }
});

$("mobile").addEventListener("input", (e) => (e.target.value = e.target.value.replace(/\D/g, "")));

$("signupForm").addEventListener("submit", (e) => {
  e.preventDefault();
  $("msg").hidden = true;
  const data = {
    firstName: $("firstName").value.trim(),
    middleName: $("middleName").value.trim(),
    lastName: $("lastName").value.trim(),
    birthDate: birth,
    age: Number($("age").value),
    mobile: $("mobile").value.trim(),
    street: $("street").value.trim(),
    brgy: $("brgy").value.trim(),
    city: $("city").value.trim()
  };
  if (!data.firstName || !data.lastName) return say("Enter your first and last name.");
  if (!birth) return say("Choose your birth date.");
  if (data.age < 18) return say("You must be at least 18 years old to create an account.");
  if (!/^09\d{9}$/.test(data.mobile)) return say("Enter an 11-digit mobile number starting with 09.");
  if (!data.street || !data.brgy || !data.city) return say("Complete your address: street, barangay and city.");
  sessionStorage.setItem(KEY, JSON.stringify(data));
  location.href = "signup2.html";
});

try {
  const saved = JSON.parse(sessionStorage.getItem(KEY) || "null");
  if (saved) {
    ["firstName", "middleName", "lastName", "mobile", "street", "brgy", "city"].forEach((k) => ($(k).value = saved[k] || ""));
    if (saved.birthDate) setBirth(saved.birthDate);
  }
} catch (e) {
  sessionStorage.removeItem(KEY);
}