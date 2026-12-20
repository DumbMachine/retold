import assert from "node:assert/strict";
import { test } from "node:test";

import { PASS_CHARS, passesOf, tellPrompt, tellWhole, unitsFrom, type Telling } from "./telling.ts";

const article = (chars: number) => Array.from({ length: Math.ceil(chars / 400) }, (_, at) => `Paragraph ${at} opens. ${"It says something new, and then it says why. ".repeat(8)}Mark ${at}.`).join("\n\n");
const bare = (text: string) => text.replace(/\s+/g, " ");

test("the passes together hold every word of every source, in order", () => {
  for (const chars of [300, 5_000, 12_500, 30_000, 120_000]) {
    const sources = [{ head: "", text: article(chars) }, { head: "", text: "A second report, with one more fact in it." }];
    const passes = passesOf(sources);
    assert.equal(bare(passes.join(" ")), bare(sources.map((source) => unitsFrom(source.text).join(" ")).join(" ")));
    for (const pass of passes) assert.ok(pass.length <= PASS_CHARS * 1.1, `${pass.length}`);
    // About even, so the last is never a scrap told on its own.
    if (passes.length > 1) assert.ok((passes.at(-1)?.length ?? 0) > PASS_CHARS / 3, `${passes.at(-1)?.length} of ${chars}`);
  }
});

test("a source that runs over is named again, and one with no text is a headline", () => {
  const passes = passesOf([{ head: "From A: One", text: article(20_000) }, { head: "From B: Two", text: "" }]);
  assert.match(passes[0] ?? "", /^From A: One\n/);
  assert.match(passes[1] ?? "", /^From A: One \(continued\)\n/);
  assert.match(passes.at(-1) ?? "", /From B: Two\n\n\(headline only\)$/);
});

test("a long text is told to its end, each pass going on from what was told", async () => {
  const job: Telling = { about: "Tell it.", sources: [{ head: "", text: article(30_000) }], opening: "First a title.", closing: "Last a line.", style: "Dry." };
  const prompts: string[] = [];
  const told = await tellWhole(async (_instructions, prompt) => {
    prompts.push(prompt);
    return ` Telling ${prompts.length}. `;
  }, job);
  assert.equal(prompts.length, 3);
  assert.equal(told, "Telling 1.\n\nTelling 2.\n\nTelling 3.");
  assert.match(prompts[0] ?? "", /First a title/);
  assert.doesNotMatch(prompts[0] ?? "", /Last a line|Told so far/);
  assert.match(prompts[1] ?? "", /Told so far:\nTelling 1\./);
  assert.match(prompts[2] ?? "", /Last a line[^]*Told so far:\nTelling 1\.\n\nTelling 2\./);
  assert.match(prompts[2] ?? "", /Mark 74\.$/);
  for (const prompt of prompts) assert.match(prompt, /How stories are told here: Dry\./);
});

test("half a telling is not a telling", async () => {
  let asked = 0;
  assert.equal(await tellWhole(async () => ((asked += 1) === 1 ? "The first part." : ""), { about: "", sources: [{ head: "", text: article(30_000) }] }), "");
  assert.equal(asked, 2);
});

test("one short text is asked for in one piece, with no talk of parts", () => {
  const job: Telling = { about: "Tell it.", sources: [{ head: "", text: "It rained." }] };
  assert.doesNotMatch(tellPrompt(job, passesOf(job.sources), 0, ""), /parts that are heard/);
});
