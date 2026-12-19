import assert from "node:assert/strict";
import { test } from "node:test";

import { scoreOf, snippetOf, termsOf } from "./search.ts";

test("a query is its words, and a quoted phrase stays whole", () => {
  assert.deepEqual(termsOf('  Interest "rate cuts" fed '), ["interest", "rate cuts", "fed"]);
});

test("every word must be found, and a word in the title counts for more", () => {
  assert.equal(scoreOf(["fed", "rates"], "The Fed holds", "rates stay where they were"), 4);
  assert.equal(scoreOf(["fed", "bitcoin"], "The Fed holds", "rates stay where they were"), 0);
  assert.equal(scoreOf([], "a", "b"), 0);
});

test("a snippet shows the words around the match", () => {
  const text = `${"Before. ".repeat(30)}The central bank held rates at five percent on Wednesday. ${"After. ".repeat(30)}`;
  const snippet = snippetOf(["central bank"], text);
  assert.match(snippet, /central bank held rates/);
  assert.ok(snippet.startsWith("…"));
  assert.ok(snippet.length < 200);
});
