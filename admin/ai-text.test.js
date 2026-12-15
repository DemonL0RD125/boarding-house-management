import test from "node:test";
import assert from "node:assert/strict";
import { clip, numbersIn, onlyKnownNumbers, cleanText, cleanTitle, guessNotice } from "./ai-text.js";

const RULES = "Curfew is 10:00 PM. Visitors 8:00 AM to 8:00 PM. Quiet 6:00 AM. Move out 30 days.";

test("clip trims, collapses spaces and cuts length", () => {
  assert.equal(clip("  a   b \n c ", 50), "a b c");
  assert.equal(clip("abcdef", 3), "abc");
  assert.equal(clip(null, 5), "");
});

test("numbersIn ignores leading zeros", () => {
  assert.deepEqual(numbersIn("March 05 at 7:30"), ["5", "7", "30"]);
});

test("onlyKnownNumbers accepts admin numbers and rule numbers only", () => {
  assert.equal(onlyKnownNumbers("Meeting on 5 at 7", "meeting march 5 at 7pm"), true);
  assert.equal(onlyKnownNumbers("Meeting on 12", "meeting march 5"), false);
  assert.equal(onlyKnownNumbers("Gate locks at 10", "reminder", RULES), true);
  assert.equal(onlyKnownNumbers("Due on 05", "due 5"), true);
});

test("cleanText without digits rejects digits and brackets", () => {
  assert.equal(cleanText("Pay by the 5th", "fb", 100), "fb");
  assert.equal(cleanText("Hello [name]", "fb", 100), "fb");
  assert.equal(cleanText("Hello there", "fb", 100), "Hello there");
  assert.equal(cleanText("", "fb", 100), "fb");
});

test("cleanText with allowDigits blocks invented numbers", () => {
  const opts = { allowDigits: true, source: "meeting on march 5 at 7pm", extra: RULES };
  assert.equal(cleanText("Meeting on March 5 at 7.", "fb", 300, opts), "Meeting on March 5 at 7.");
  assert.equal(cleanText("Meeting on March 9 at 7.", "fb", 300, opts), "fb");
  assert.equal(cleanText("Pay 1500 now", "fb", 300, opts), "fb");
  assert.equal(cleanText("Use <b>this</b>", "fb", 300, opts), "fb");
});

test("cleanTitle keeps known numbers, drops invented ones", () => {
  assert.equal(cleanTitle("Meeting on March 5", "meeting march 5"), "Meeting on March 5");
  assert.equal(cleanTitle("Meeting on March 9", "meeting march 5"), "");
  assert.equal(cleanTitle("Curfew 10 PM", "curfew reminder", RULES), "Curfew 10 PM");
});

test("guessNotice falls back to keywords", () => {
  assert.deepEqual(guessNotice("remind overdue tenants"), { audience: "overdue", kind: "overdue", language: "English" });
  assert.deepEqual(guessNotice("paalala sa bayad tagalog"), { audience: "unpaid", kind: "upcoming", language: "Tagalog" });
  assert.equal(guessNotice("hello world"), null);
});