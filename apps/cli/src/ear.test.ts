import assert from "node:assert/strict";
import test from "node:test";

import { EAR_BRIEF, EAR_RULES, forTheVoice } from "./ear.ts";

test("units after a number are said in words, one in the singular", () => {
  assert.equal(forTheVoice("An average of 1.005713 CM per day."), "An average of 1.005713 centimetres per day.");
  assert.equal(forTheVoice("It ran 1 km, then 12km more at 30 km/h."), "It ran 1 kilometre, then 12 kilometres more at 30 kilometres per hour.");
  assert.equal(forTheVoice("It was 25°C."), "It was 25 degrees Celsius.");
});

test("a unit is left alone when it is part of something else", () => {
  assert.equal(forTheVoice("Take 10 mg/dL."), "Take 10 mg/dL.");
  assert.equal(forTheVoice("The kmart opened."), "The kmart opened.");
  assert.equal(forTheVoice("A 5 m drop."), "A 5 m drop.");
});

test("a web address is said as its site, and keeps the sentence's full stop", () => {
  assert.equal(forTheVoice("Read it at https://www.lesswrong.com/posts/WKt2/trying-to."), "Read it at lesswrong dot com.");
  assert.equal(forTheVoice("(see https://github.com/a/b)"), "(see github dot com)");
});

test("abbreviations a voice reads letter by letter become words", () => {
  assert.equal(forTheVoice("Fruit, e.g. apples, i.e. food, etc. Then Spain vs France."), "Fruit, for example apples, that is food, et cetera. Then Spain versus France.");
  assert.equal(forTheVoice("Apples, pears, etc., all of them."), "Apples, pears, et cetera, all of them.");
});

test("Dr. before a name is Doctor, and a street is left alone", () => {
  assert.equal(forTheVoice("Chaired by Dr. Ana Ruiz."), "Chaired by Doctor Ana Ruiz.");
  assert.equal(forTheVoice("Dr. Ruiz said so."), "Doctor Ruiz said so.");
  assert.equal(forTheVoice("It is on Elm Dr. Then it rained."), "It is on Elm Dr. Then it rained.");
});

test("ranges, multipliers and symbols are said as words", () => {
  assert.equal(forTheVoice("From 2019-2021 it grew 30,000x, then 2.5× more."), "From 2019 to 2021 it grew 30,000 times, then 2.5 times more.");
  assert.equal(forTheVoice("Pages 5–7 hold ~40 notes on R&D and Tom & Jerry."), "Pages 5 to 7 hold about 40 notes on R&D and Tom and Jerry.");
});

test("what is not a range or a multiplier is left alone", () => {
  assert.equal(forTheVoice("In 2019 — 3 people came. A 4x4 grid. Code 0x1F."), "In 2019 — 3 people came. A 4x4 grid. Code 0x1F.");
  assert.equal(forTheVoice("It was 2024-05-01."), "It was 2024-05-01.");
});

test("markup and footnote markers are taken out", () => {
  assert.equal(forTheVoice("## Results The **main** point[3] is `fast`."), "Results The main point is fast.");
});

test("plain prose passes through unchanged", () => {
  const text = "The mayor said the bridge will close on the third of April, after nine years.";
  assert.equal(forTheVoice(text), text);
});

test("the rules carry the number rule and the promise to keep every fact", () => {
  const all = EAR_RULES.join("\n");
  assert.match(all, /just under half/);
  assert.match(all, /Every fact stays/);
  assert.match(EAR_BRIEF, /Every fact stays/);
});
