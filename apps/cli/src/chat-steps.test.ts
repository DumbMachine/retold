import assert from "node:assert/strict";
import { test } from "node:test";

import { compactJson, compactResult, troubleText } from "./chat-steps.ts";

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

test("a long text is cut inside the JSON, and how long it was is kept", () => {
  const told = JSON.parse(compactResult(JSON.stringify({ text: words(1_240) }))) as { text: string; textWords: number };
  assert.equal(told.textWords, 1_240);
  assert.ok(told.text.endsWith("…"));
  assert.ok(told.text.length < 500);
});

test("short answers come through as they are", () => {
  assert.deepEqual(JSON.parse(compactResult('{"id":"a","added":["One","Two"]}')), { id: "a", added: ["One", "Two"] });
});

test("pieces written for a playlist keep their titles and their lengths", () => {
  const items = Array.from({ length: 8 }, (_, index) => ({ kind: "piece", title: `Part ${index + 1}`, text: words(700), sources: [{ title: "A", url: "https://a.example/" }] }));
  const told = JSON.parse(compactJson({ id: "list", items })) as { items: { title: string; textWords: number }[] };
  assert.equal(told.items.length, 8);
  assert.deepEqual(told.items.map((item) => item.textWords), Array(8).fill(700));
});

test("a very large answer still parses and stays small", () => {
  const big = { name: "Feed", posts: Array.from({ length: 400 }, (_, index) => ({ title: `Post ${index} ${words(40)}`, body: words(900), tags: ["a", "b"], more: { deep: words(80) } })) };
  const text = compactJson(big);
  assert.ok(text.length <= 6_000, String(text.length));
  assert.equal((JSON.parse(text) as { postsCount: number }).postsCount, 400);
});

test("text that is not JSON is one field, and the harness's marks are dropped", () => {
  assert.deepEqual(JSON.parse(compactResult("All done")), { text: "All done" });
  assert.equal(troubleText("<harness>\n[error] There is no page at that address.\n</harness>"), "There is no page at that address.");
  assert.deepEqual(JSON.parse(compactResult('{"ok":true}\n<harness>\n[warning] cut\n</harness>')), { ok: true });
});
