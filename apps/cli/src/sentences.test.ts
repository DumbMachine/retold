import assert from "node:assert/strict";
import test from "node:test";

import { splitSentences } from "../../web/src/sentences.ts";

const texts = (value: string) => splitSentences(value).map((sentence) => sentence.text);

test("ordinary sentences split, and every character belongs to one of them", () => {
  const text = 'He sold yarn. "Is that all?" she asked. It was not! Then the licence came.';
  assert.deepEqual(texts(text), ["He sold yarn.", '"Is that all?" she asked.', "It was not!", "Then the licence came."]);
  const parts = splitSentences(text);
  assert.equal(parts[0]?.start, 0);
  assert.equal(parts.at(-1)?.end, text.length);
  for (let index = 1; index < parts.length; index += 1) assert.equal(parts[index]?.start, parts[index - 1]?.end);
});

test("initials stay with their name", () => {
  assert.deepEqual(texts("The critic was R. K. Hazare of the planning commission. He wrote two reports."), ["The critic was R. K. Hazare of the planning commission.", "He wrote two reports."]);
  assert.deepEqual(texts("Then J. R. D. Tata spoke. G. D. Birla did not."), ["Then J. R. D. Tata spoke.", "G. D. Birla did not."]);
});

test("titles and short forms do not end a sentence", () => {
  assert.deepEqual(texts("Mr. Ambani met Dr. Singh at St. Xavier's. They talked."), ["Mr. Ambani met Dr. Singh at St. Xavier's.", "They talked."]);
  assert.deepEqual(texts("He exported goods, e.g. nylon and rayon, to the U.S. market. It paid."), ["He exported goods, e.g. nylon and rayon, to the U.S. market.", "It paid."]);
  assert.deepEqual(texts("Reliance vs. Bombay Dyeing ran for years. Nobody won."), ["Reliance vs. Bombay Dyeing ran for years.", "Nobody won."]);
});

test("a short form that can end a sentence does so only before a capital", () => {
  assert.deepEqual(texts("They met at 9 a.m. on Monday. The deal closed at 5 p.m. Everyone left."), ["They met at 9 a.m. on Monday.", "The deal closed at 5 p.m.", "Everyone left."]);
  assert.deepEqual(texts("He owned mills, shops, etc. and a bank. She sold to Tata Inc. The price was high."), ["He owned mills, shops, etc. and a bank.", "She sold to Tata Inc.", "The price was high."]);
});

test("numbers keep their points", () => {
  assert.deepEqual(texts("Margins rose 3.5 per cent to Rs. 1.2 billion. Then they fell."), ["Margins rose 3.5 per cent to Rs. 1.2 billion.", "Then they fell."]);
});

test("the last sentence needs no full stop, and an initial at the very end still ends", () => {
  assert.deepEqual(texts("First one. And the rest"), ["First one.", "And the rest"]);
  assert.deepEqual(texts("They chose plan B."), ["They chose plan B."]);
});
