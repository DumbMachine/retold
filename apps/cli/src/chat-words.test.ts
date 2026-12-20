import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { clock, roundFrom, searchOf, tally, TOOLS, wordsFor, type StepTool, type StepTurn } from "../../web/src/components/chat/steps.ts";

const page = (id: string, url: string, over: Partial<StepTool> = {}): StepTool => ({ id, name: "read_page", status: "done", input: JSON.stringify({ url }), result: JSON.stringify({ text: "Some…", textWords: 1_240 }), at: 1_000, ms: 800, ...over });

test("every tool the agent can call has words of its own", async () => {
  const sources = await Promise.all(["mcp.ts", "mcp-control.ts"].map((file) => readFile(new URL(file, import.meta.url), "utf8")));
  const names = sources.flatMap((source) => [...source.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((match) => match[1] ?? ""));
  assert.ok(names.length > 60);
  assert.deepEqual(names.filter((name) => !(name in TOOLS)), []);
});

test("a step says what was read, how much of it, and why when it was not", () => {
  const read = wordsFor(page("a", "https://www.cnbc.com/make-it/whop.html"), "done");
  assert.deepEqual([read.verb, read.what, read.note, read.href], ["Read", "cnbc.com/make-it/whop.html", "1,240 words", "https://www.cnbc.com/make-it/whop.html"]);
  const failed = wordsFor(page("b", "https://x.example/", { status: "error", result: "The site does not let the app read it." }), "error");
  assert.deepEqual([failed.verb, failed.what, failed.note], ["Could not read", "x.example", "The site does not let the app read it."]);
});

test("a search engine's address is a search, and its home page is a page", () => {
  assert.equal(searchOf("https://duckduckgo.com/html/?q=whop+history"), "whop history");
  assert.equal(searchOf("https://duckduckgo.com/about"), undefined);
  assert.equal(searchOf("https://notgoogle.example/?q=x"), undefined);
  assert.equal(wordsFor(page("c", "https://duckduckgo.com/html/?q=whop+history"), "running").verb, "Searching the web for");
});

test("a round holds the work, its times and the answer", () => {
  const written: StepTool = { id: "w", name: "add_to_playlist", status: "done", input: JSON.stringify({ items: [{ kind: "piece", title: "One", text: "a…", textWords: 700 }] }), result: JSON.stringify({ name: "Whop", added: ["One"] }), at: 45_000, ms: 10 };
  const turns: StepTurn[] = [
    { role: "assistant", text: "I'll look first.", thinking: "Where to start", tools: [page("a", "https://a.example/"), page("b", "https://b.example/", { status: "error", result: "There is no page at that address." })], at: 100, ms: 900 },
    { role: "assistant", text: "", tools: [written], at: 5_000, ms: 40_000 },
    { role: "assistant", text: "Done.", at: 45_100, ms: 2_000 },
  ];
  const round = roundFrom(turns, 50);
  assert.deepEqual(round.steps.map((step) => step.kind), ["thought", "said", "tool", "tool", "tool"]);
  assert.equal(round.answer, "Done.");
  assert.equal(clock((round.endedAt ?? 0) - (round.startedAt ?? 0)), "47s");
  // Writing is the model's time, and the call that hands it over takes none.
  assert.equal(round.steps[4]?.kind === "tool" && round.steps[4].ms, 40_010);
  assert.deepEqual(tally(round.steps), { said: ["1 page read", "1 other step"], failed: "1 page could not be read" });
});

test("a round with nothing said at its end gives its last words, and work cut off is stopped", () => {
  const round = roundFrom([{ role: "assistant", text: "Let me look.", tools: [page("a", "https://a.example/", { status: "running" })] }], undefined);
  assert.equal(round.answer, "Let me look.");
  assert.deepEqual(round.steps.map((step) => step.kind === "tool" && step.state), ["stopped"]);
});

test("what is arriving is an answer until it turns out to be words before more work", () => {
  const live = { partial: "Good, those", thinking: "", activity: [] };
  assert.equal(roundFrom([], 0, live).answer, "Good, those");
  const working = roundFrom([], 0, { ...live, activity: [page("a", "https://a.example/", { status: "running" })] });
  assert.equal(working.answer, "");
  assert.deepEqual(working.steps.map((step) => step.kind), ["said", "tool"]);
});

test("times are short to read", () => {
  assert.deepEqual([300, 999, 12_400, 131_000, 120_000, 3_840_000].map(clock), ["0.3s", "1s", "12s", "2m 11s", "2m", "1h 4m"]);
});
