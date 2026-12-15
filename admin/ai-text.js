const UNSAFE = /[\[\]{}<>]/;
const UNSAFE_OR_DIGIT = /[\d\[\]{}<>]/;

export const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

export const numbersIn = (s) => (String(s ?? "").match(/\d+/g) || []).map((n) => n.replace(/^0+(?=\d)/, ""));

// Every number in `text` must appear in `source` (what the admin typed) or in `extra` (the house rules).
export const onlyKnownNumbers = (text, source, extra = "") => {
  const known = new Set([...numbersIn(source), ...numbersIn(extra)]);
  return numbersIn(text).every((n) => known.has(n));
};

export const cleanText = (value, fallback, max, { allowDigits = false, source = "", extra = "" } = {}) => {
  const text = clip(value, max);
  if (!text) return fallback;
  if (allowDigits) return !UNSAFE.test(text) && onlyKnownNumbers(text, source, extra) ? text : fallback;
  return UNSAFE_OR_DIGIT.test(text) ? fallback : text;
};

export const cleanTitle = (value, source, extra = "") => {
  const title = clip(value, 80);
  return !UNSAFE.test(title) && onlyKnownNumbers(title, source, extra) ? title : "";
};

export const guessNotice = (text) => {
  const t = String(text || "").toLowerCase();
  const language = /tagalog|filipino/.test(t) ? "Tagalog" : "English";
  if (/overdue|late|lampas|atrasado|delayed|not paid yet|hindi pa nagbayad/.test(t)) return { audience: "overdue", kind: "overdue", language };
  if (/due|incoming|upcoming|coming|monthly|reminder|paalala|bayad/.test(t)) return { audience: "unpaid", kind: "upcoming", language };
  return null;
};