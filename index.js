const NEXT_PAGE = "user/login.html";

const greeting = document.getElementById("greeting");
const continueBtn = document.getElementById("continueBtn");

const hour = new Date().getHours();
greeting.textContent = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

continueBtn.addEventListener("click", () => {
  location.href = NEXT_PAGE;
});