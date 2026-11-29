import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAnalytics, isSupported } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAqr1o2DEeLm25ZgxpGqToBRwMLQQ1OkLU",
  authDomain: "boarding-house-managemen-c64e9.firebaseapp.com",
  projectId: "boarding-house-managemen-c64e9",
  storageBucket: "boarding-house-managemen-c64e9.firebasestorage.app",
  messagingSenderId: "800503223600",
  appId: "1:800503223600:web:6cf15649d2b73cc4a324f5",
  measurementId: "G-64JMHQFR7P"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Analytics only works on http(s) pages, so check support first
// (otherwise it throws an error when the page is opened as file://).
let analytics = null;
isSupported()
  .then((supported) => {
    if (supported) analytics = getAnalytics(app);
  })
  .catch(() => {});

export { app, auth, db, analytics };