import assert from "node:assert/strict";
import { test } from "node:test";

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { addFile, cutPrompt, kindOf, nextStory, outlinePrompt, parseCut, parseOverview, parseParts, passageOf, plainCut, progressOf, readPassageRange, readWork, renameWork, resumeWork, roughOf, saneTitle, seams, splitTelling, summaryOf, titleFromName, headingIn, lengthsOf, detailOf, median, nextStudy, parseStudy, stagesOf, steadyLeft, studyGroups, storyTelling, studyPrompt, windowEnd, wantStory, youtubeId, type Work, postText, sameAddressKey, readingStep, videoPageTitle, issuePost, retellEstimate, retellWork, setRetelling } from "./library.ts";
import { passesOf, tellPrompt, unitsFrom } from "./telling.ts";

const promptOf = (...args: Parameters<typeof storyTelling>) => {
  const job = storyTelling(...args);
  return tellPrompt(job, passesOf(job.sources), 0, "");
};

const sentence = "The quick brown fox jumps over the lazy dog and then rests for a while under the old oak tree. ";

test("text becomes units of a few sentences, never cut inside one", () => {
  const units = unitsFrom(`${sentence.repeat(30)}\n\nShort line.\n\n${sentence.repeat(6)}`);
  assert.ok(units.length >= 4);
  for (const unit of units) {
    assert.ok(unit.length <= 1_800, `unit of ${unit.length}`);
    assert.match(unit, /[.!?]$/);
  }
  // A short paragraph joins what follows it instead of standing alone.
  assert.ok(units.every((unit) => unit !== "Short line."));
});

test("a word broken across lines by a PDF is joined", () => {
  assert.match(unitsFrom(`${"word ".repeat(100)}impor-\ntant thing.`).join(" "), /important thing\./);
});

test("text with no full stops is still divided", () => {
  const units = unitsFrom("word ".repeat(2_000));
  assert.ok(units.length > 5);
  assert.ok(units.every((unit) => unit.length <= 1_800));
});

test("a window holds about one reading and always moves forward", () => {
  const units = Array.from({ length: 200 }, () => "x".repeat(700));
  const end = windowEnd(units, 0);
  assert.ok(end > 40 && end < 80);
  assert.equal(windowEnd(["x".repeat(90_000), "y"], 0), 1);
  assert.equal(windowEnd(units, 190), 200);
});

test("the prompt shows numbered units and asks to ignore chapters", () => {
  const prompt = cutPrompt({ title: "On War", author: "Clausewitz", kind: "book" }, ["a", "b", "c", "d"], 1, 3, false);
  assert.match(prompt, /"On War" by Clausewitz/);
  assert.match(prompt, /\[1\] b\n\[2\] c$/);
  assert.match(prompt, /Ignore chapter/);
  assert.match(prompt, /"open"/);
  assert.doesNotMatch(cutPrompt({ title: "", kind: "video" }, ["a"], 0, 1, true), /"open"/);
});

test("cuts are kept in order, inside the window, without overlap", () => {
  const answer = JSON.stringify({
    stories: [
      { from: 14, to: 20, title: "Second", about: "b" },
      { from: 10, to: 15, title: "First", about: "a" },
      { from: 30, to: 99, title: "Runs past the end", about: "c" },
      { from: 22, to: 21, title: "Backwards", about: "" },
      { from: 25, to: 26, title: "", about: "no title" },
    ],
    open: 30,
  });
  const found = parseCut(`Here you go: ${answer}`, 10, 40, false);
  assert.deepEqual(
    found?.cuts.map((cut) => [cut.from, cut.to, cut.title]),
    [
      [10, 15, "First"],
      // Units 21 to 29 were neither in a story nor skipped, so they are not lost.
      [16, 29, "Second"],
    ],
  );
  // The unfinished story is cut again with what follows it.
  assert.equal(found?.next, 30);
});

test("the last window keeps its final story and a long story is divided", () => {
  const found = parseCut(JSON.stringify({ stories: [{ from: 0, to: 49, title: "Long", about: "" }] }), 0, 50, true);
  assert.deepEqual(
    found?.cuts.map((cut) => [cut.from, cut.to, cut.title]),
    [
      [0, 21, "Long, part 1"],
      [22, 43, "Long, part 2"],
      [44, 49, "Long, part 3"],
    ],
  );
  assert.equal(found?.next, 50);
  assert.equal(parseCut("no json here", 0, 10, true), undefined);
});

test("an open mark that does not move forward is ignored", () => {
  assert.equal(parseCut(JSON.stringify({ stories: [], skip: [{ from: 5, to: 19 }], open: 5 }), 5, 20, false)?.next, 20);
});

test("no unit is lost between stories unless it was said to be skipped", () => {
  const answer = { stories: [{ from: 3, to: 6, title: "One", about: "" }, { from: 10, to: 12, title: "Two", about: "" }], skip: [{ from: 0, to: 1 }, { from: 14, to: 19 }] };
  // Unit 2 was forgotten before the first story, 7 to 9 between the two, and 13 after the last.
  assert.deepEqual(parseCut(JSON.stringify(answer), 0, 20, true)?.cuts.map((cut) => [cut.from, cut.to]), [[2, 9], [10, 13]]);
  assert.deepEqual(parseCut(JSON.stringify({ stories: answer.stories }), 0, 20, true)?.cuts.map((cut) => [cut.from, cut.to]), [[0, 9], [10, 19]]);
  // What is left open is for the next window, and no stories with nothing skipped is not an answer.
  const open = parseCut(JSON.stringify({ ...answer, skip: [], open: 15 }), 0, 20, false);
  assert.deepEqual([open?.cuts.at(-1)?.to, open?.next], [14, 15]);
  assert.equal(parseCut(JSON.stringify({ stories: [] }), 0, 20, true), undefined);
});

test("with no model the text is cut evenly and named by how it begins", () => {
  const cuts = plainCut(["It begins here. More.", ...Array.from({ length: 24 }, () => "Text.")], 0, 25);
  assert.deepEqual(cuts.map((cut) => [cut.from, cut.to]), [
    [0, 9],
    [10, 19],
    [20, 24],
  ]);
  assert.equal(cuts[0]?.title, "It begins here.");
});

test("a passage is its units, and the retelling is asked to stay inside it", () => {
  assert.equal(passageOf(["a", "b", "c", "d"], { from: 1, to: 2 }), "b\n\nc");
  const prompt = promptOf({ title: "On War", kind: "book" }, { title: "Friction", about: "Why plans fail." }, "PASSAGE", { style: "Numbers first." });
  assert.match(prompt, /"On War"[^]*It is "Friction"\. Why plans fail\./);
  assert.match(prompt, /Retell all of it[^]*This is not a summary/);
  // Nothing is said about who is listening, and a passage that teaches is taught in full.
  assert.match(prompt, /You know nothing about who is listening/);
  assert.match(prompt, /give every step in order with the writer's own example/);
  assert.match(prompt, /Numbers first\./);
  assert.match(prompt, /PASSAGE$/);
});

test("an address or a file name says what kind of thing it is", () => {
  assert.equal(kindOf("https://www.youtube.com/watch?v=abcdefghijk").reader, "youtube");
  assert.equal(kindOf("https://youtu.be/abcdefghijk").reader, "youtube");
  assert.equal(kindOf("https://example.com/paper.pdf?download=1").reader, "pdf");
  assert.equal(kindOf("https://example.com/essay").reader, "page");
  assert.equal(kindOf("Deep Work.epub").reader, "epub");
  assert.equal(kindOf("notes.md").reader, "text");
  assert.equal(youtubeId("https://www.youtube.com/watch?t=3&v=UF8uR6Z6KLc"), "UF8uR6Z6KLc");
  assert.equal(youtubeId("https://youtu.be/UF8uR6Z6KLc?si=x"), "UF8uR6Z6KLc");
  assert.equal(youtubeId("https://example.com"), undefined);
});

const titles = Array.from({ length: 20 }, (_, index) => ({ title: `Story ${index}`, about: `About ${index}.` }));

test("the outline prompt lists the stories by number and asks for what it is told to", () => {
  const both = outlinePrompt({ title: "Spin", kind: "book" }, titles, 0, 20, { parts: true, overview: true });
  assert.match(both, /\[0\] Story 0 — About 0\./);
  assert.match(both, /\[19\] Story 19/);
  assert.match(both, /"parts":/);
  assert.match(both, /"summary":/);
  const only = outlinePrompt({ title: "Spin", kind: "book" }, titles, 0, 20, { parts: false, overview: true });
  assert.doesNotMatch(only, /"parts":/);
});

test("parts are in order, do not overlap, and cover every story whatever the model said", () => {
  const good = parseParts(JSON.stringify({ parts: [{ first: 0, last: 6, title: "Opening", about: "A." }, { first: 7, last: 13, title: "Middle", about: "B." }, { first: 14, last: 19, title: "Close", about: "C." }] }), 0, 20);
  assert.deepEqual(good?.map((part) => [part.first, part.last]), [[0, 6], [7, 13], [14, 19]]);
  // Out of order, overlapping, a gap at the start and at the end, one part outside, one twice, one unnamed.
  const mess = parseParts(
    JSON.stringify({ parts: [{ first: 12, last: 30, title: "Late" }, { first: 2, last: 14, title: "Early" }, { first: 12, last: 13, title: "Again" }, { first: 44, last: 50, title: "Nowhere" }, { first: 6, last: 8, title: "" }, { first: 16, last: 17, title: "End" }] }),
    0,
    20,
  );
  assert.deepEqual(mess?.map((part) => [part.title, part.first, part.last]), [["Early", 0, 11], ["Late", 12, 15], ["End", 16, 19]]);
  let next = 0;
  for (const part of mess ?? []) {
    assert.equal(part.first, next);
    assert.ok(part.last >= part.first);
    next = part.last + 1;
  }
  assert.equal(next, 20);
  // A window that does not start at zero keeps its own numbers.
  assert.deepEqual(parseParts(JSON.stringify({ parts: [{ first: 245, title: "A" }, { first: 250, title: "B" }] }), 240, 260)?.map((part) => [part.first, part.last]), [[240, 249], [250, 259]]);
  assert.equal(parseParts(JSON.stringify({ parts: [{ first: 0, title: "Everything" }] }), 0, 20), undefined);
  assert.equal(parseParts("no json here", 0, 20), undefined);
  assert.equal(parseParts("", 0, 20), undefined);
});

test("an overview keeps a summary and at most ten people and ideas", () => {
  const overview = parseOverview(
    JSON.stringify({ summary: " What it is. ", people: [...Array.from({ length: 14 }, (_, index) => ({ name: `P${index}`, who: "someone" })), { name: "", who: "nobody" }], ideas: [{ name: "Anchoring", what: "The first number sets the range." }, { name: "Empty" }] }),
  );
  assert.equal(overview?.summary, "What it is.");
  assert.equal(overview?.people.length, 10);
  assert.deepEqual(overview?.ideas, [{ name: "Anchoring", what: "The first number sets the range." }]);
  assert.equal(parseOverview(JSON.stringify({ people: [] })), undefined);
});

function workWith(change: Partial<Work>): Work {
  return { id: "w", title: "W", kind: "book", origin: "w.pdf", addedAt: 0, status: "cutting", units: 800, chars: 600_000, cutTo: 0, stories: [], ...change };
}
const story = (index: number, spoken?: string, fails?: number) => ({ id: `s${index}`, title: `S${index}`, about: "", from: index * 10, to: index * 10 + 9, chars: 7_000, ...(spoken ? { spoken, seconds: 100 } : {}), ...(fails ? { fails } : {}) });

test("what the listener asked for is written first, then the opening stories, then the rest", () => {
  const cutting = workWith({ cutTo: 300, stories: Array.from({ length: 30 }, (_, index) => story(index)) });
  assert.equal(nextStory(cutting), 0);
  assert.equal(nextStory(cutting, [17, 18]), 17);
  // While the text is still being cut, only the first few are written ahead of the cutting.
  const opened = workWith({ cutTo: 300, stories: Array.from({ length: 30 }, (_, index) => story(index, index < 3 ? "told" : undefined)) });
  assert.equal(nextStory(opened), -1);
  assert.equal(nextStory({ ...opened, cutTo: null }), 3);
  // A story that is already written is not wanted again, and one the model failed on waits.
  assert.equal(nextStory({ ...opened, cutTo: null }, [1, 2]), 3);
  const failed = workWith({ cutTo: null, stories: [story(0, "told"), story(1, undefined, 1), story(2), story(3)] });
  assert.equal(nextStory(failed), 2);
});

test("progress is one number that only goes up, with a plain sentence", () => {
  const stories = (count: number, written: number) => Array.from({ length: count }, (_, index) => story(index, index < written ? "told" : undefined));
  const steps: Work[] = [
    workWith({ status: "reading", units: 0, chars: 0 }),
    workWith({ cutTo: 0 }),
    workWith({ cutTo: 310, stories: stories(54, 3) }),
    workWith({ cutTo: 790, stories: stories(140, 3) }),
    workWith({ status: "writing", cutTo: null, stories: stories(142, 3) }),
    workWith({ status: "writing", cutTo: null, stories: stories(142, 90) }),
    workWith({ status: "ready", cutTo: null, stories: stories(142, 142) }),
  ];
  const ok = { state: "ok" };
  const seen = steps.map((work) => progressOf(work, 0, ok));
  for (let index = 1; index < seen.length; index += 1) assert.ok((seen[index]?.fraction ?? 0) >= (seen[index - 1]?.fraction ?? 0), `step ${index}`);
  assert.equal(seen[0]?.stage, "reading");
  assert.equal(seen[2]?.detail, "Finding the stories: 39% of the text read, 54 stories found");
  assert.equal(seen[5]?.detail, "Retelling the stories: 90 of 142");
  assert.equal(seen[5]?.secondsLeft, 52 * 40);
  assert.equal(seen[6]?.fraction, 1);
  assert.equal(seen[6]?.stage, "done");
  // The estimate follows what the model has really been taking.
  assert.equal(progressOf(workWith({ status: "writing", cutTo: null, stories: stories(142, 90), pace: { write: 10_000 } }), 0, ok).secondsLeft, 520);
  const paused = progressOf(workWith({ status: "paused", cutTo: null, stories: stories(142, 90), retryAt: 5 * 60_000, error: "The model did not answer." }), 0);
  assert.equal(paused.stage, "paused");
  assert.equal(paused.detail, "The model did not answer. It tries again in 5 minutes. Retelling the stories: 90 of 142. What is ready can be heard now, and the rest in its original words.");
  // Waiting on the model gives no time it cannot keep.
  assert.equal(paused.secondsLeft, undefined);
  assert.equal(paused.waiting, true);
  const away = progressOf(workWith({ cutTo: 0 }), 0, { state: "limited" });
  assert.equal(away.secondsLeft, undefined);
  assert.equal(away.waiting, true);
  assert.equal(away.detail, "Waiting for the model. File read. Finding the stories in it. It can be heard now in its original words.");
  const summary = summaryOf(workWith({ status: "writing", cutTo: null, stories: stories(142, 90), parts: [{ title: "A", about: "", first: 0, last: 141 }] }));
  assert.equal(summary.stories, 142);
  assert.equal(summary.written, 90);
  assert.equal(summary.partCount, 1);
});

test("a file is in the library at once and its text is read afterwards", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  try {
    const added = await addFile("Field_notes.txt", Buffer.from(sentence.repeat(40)), root);
    assert.equal(added.status, "reading");
    assert.equal(added.title, "Field Notes");
    let work = await readWork(added.id, root);
    for (let tries = 0; tries < 100 && work?.status === "reading"; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      work = await readWork(added.id, root);
    }
    assert.notEqual(work?.status, "reading");
    assert.ok((work?.units ?? 0) > 3);
    assert.ok(JSON.parse(await readFile(path.join(root, "library", added.id, "units.json"), "utf8")).length > 3);

    // Something with no text in it stays in the library as a work that says why, so it can be seen and removed.
    const empty = await addFile("scan.txt", Buffer.from("too short"), root);
    let failed = await readWork(empty.id, root);
    for (let tries = 0; tries < 100 && failed?.status === "reading"; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      failed = await readWork(empty.id, root);
    }
    assert.equal(failed?.status, "error");
    assert.match(failed?.error ?? "", /has no text in it/);
    await assert.rejects(addFile("nothing.pdf", Buffer.alloc(0), root), /empty/);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await rm(root, { recursive: true, force: true });
  }
});

async function settled(id: string, root: string, until: (work: Work) => boolean): Promise<Work> {
  for (let tries = 0; tries < 400; tries += 1) {
    const work = await readWork(id, root);
    if (work && until(work)) return work;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`still ${(await readWork(id, root))?.status}`);
}

test("a long text is cut, outlined and written, and a model that stops answering only pauses it", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  const before = { dir: process.env.HELLO_AGENT_DIR, ...seams };
  process.env.HELLO_AGENT_DIR = root;
  const order: string[] = [];
  let down = false;
  let wentDown = false;
  let refuse = "";
  seams.wait = 1;
  seams.ask = async ({ prompt }) => {
    if (down) throw Object.assign(new Error("The agent did not answer (model_error)"), { detail: "429 rate_limit_error" });
    const window = /in numbered units (\d+) to (\d+)\./.exec(prompt);
    if (window) {
      const start = Number(window[1]);
      const end = Number(window[2]);
      const stories = [];
      for (let from = start; from <= end; from += 5) stories.push({ from, to: Math.min(end, from + 4), title: `From ${from}`, about: "What it is." });
      order.push("cut");
      return JSON.stringify({ stories, open: null });
    }
    if (/has been cut into short stories/.test(prompt)) {
      order.push("outline");
      const count = Number(/Below are stories 0 to (\d+)/.exec(prompt)?.[1]) + 1;
      return JSON.stringify({ summary: "A long text about a fox.", people: [{ name: "The fox", who: "It jumps." }], ideas: [], parts: [{ first: 0, title: "One", remember: ["The fox jumps over the dog.", "x"] }, { first: Math.floor(count / 2), title: "Two" }] });
    }
    const title = /It is "([^"]+)"\./.exec(prompt)?.[1] ?? "?";
    if (title === refuse) throw new Error("The agent did not answer (model_error)");
    order.push(title);
    // It goes away after the first story told once the outline is done, so how fast this runs does not matter.
    if (!wentDown && order.includes("outline")) down = wentDown = true;
    return `Told: ${title}.\nTAKEAWAY: The fox always clears the dog in ${title}.`;
  };
  try {
    await setRetelling("all", root);
    const added = await addFile("long.txt", Buffer.from(Array.from({ length: 90 }, () => sentence.repeat(8)).join("\n\n")), root);
    const cut = await settled(added.id, root, (work) => work.cutTo === null && work.outlined === true);
    assert.ok(cut.stories.length >= 12, `${cut.stories.length} stories`);
    // The opening stories are written before the rest of the text is cut, and the outline comes before the rest are written.
    assert.deepEqual(order.slice(0, 4), ["cut", "From 0", "From 5", "From 10"]);
    assert.equal(order.indexOf("outline"), order.lastIndexOf("cut") + 1);
    assert.equal(cut.parts?.length, 2);
    assert.deepEqual(cut.parts?.[0]?.remember, ["The fox jumps over the dog."]);
    assert.equal(cut.parts?.[1]?.remember, undefined);
    // The line to remember is kept beside the telling and is not part of what is spoken.
    assert.equal(cut.stories[0]?.spoken, "Told: From 0.");
    assert.equal(cut.stories[0]?.takeaway, "The fox always clears the dog in From 0.");
    assert.equal(cut.stories[0]?.scenes, undefined);
    assert.equal(cut.parts?.[1]?.last, cut.stories.length - 1);
    assert.equal(cut.overview?.summary, "A long text about a fox.");

    // The model went away: the work pauses with what it has, and says why.
    const paused = await settled(added.id, root, (work) => work.status === "paused");
    assert.equal(paused.error, "The model is at its rate limit.");
    assert.ok((paused.retryAt ?? 0) > Date.now());
    const written = paused.stories.filter((story) => story.spoken !== undefined).length;
    assert.ok(written >= 3 && written < paused.stories.length);
    assert.match(progressOf(paused).detail, /rate limit\. It tries again in 2 minutes\. Retelling the stories: \d+ of \d+\. What is ready can be heard now/);

    // It is back. One story it keeps failing on is given as its passage, and the rest go through. A story asked for comes first.
    down = false;
    const last = paused.stories.length - 1;
    refuse = paused.stories[last - 1]?.title ?? "";
    order.length = 0;
    await wantStory(added.id, last, root);
    const ready = await settled(added.id, root, (work) => work.status === "ready");
    assert.equal(order[0], ready.stories[last]?.title);
    assert.ok(ready.stories.every((story) => story.spoken !== undefined));
    assert.equal(ready.stories[last - 1]?.plain, true);
    assert.equal(ready.stories.filter((story) => story.plain).length, 1);
    assert.equal(ready.error, undefined);
    assert.equal(progressOf(ready).fraction, 1);
    assert.equal((await resumeWork(added.id, root)).status, "ready");
  } finally {
    Object.assign(seams, { ask: before.ask, wait: before.wait });
    if (before.dir === undefined) delete process.env.HELLO_AGENT_DIR;
    else process.env.HELLO_AGENT_DIR = before.dir;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("the line to remember is split from the telling, however the model wrote it", () => {
  assert.deepEqual(splitTelling("He sold yarn.\nThen he sold shares.\n\nTAKEAWAY: Licences, not factories, were the scarce thing."), { spoken: "He sold yarn. Then he sold shares.", takeaway: "Licences, not factories, were the scarce thing." });
  assert.deepEqual(splitTelling("He sold yarn.\n**Takeaway:** \"Trust was the currency of the yarn market.\""), { spoken: "He sold yarn.", takeaway: "Trust was the currency of the yarn market." });
  // No line, a line too short to mean anything, and a line with nothing above it.
  assert.deepEqual(splitTelling("He sold yarn."), { spoken: "He sold yarn." });
  assert.deepEqual(splitTelling("He sold yarn.\nTAKEAWAY: Yes."), { spoken: "He sold yarn." });
  assert.deepEqual(splitTelling("TAKEAWAY: The whole answer came as one line."), { spoken: "The whole answer came as one line." });
  // The word inside a sentence is not the mark.
  assert.equal(splitTelling("The takeaway was plain to him: sell more.").takeaway, undefined);
  assert.match(promptOf({ title: "T", kind: "book" }, { title: "S", about: "" }, "Passage.", {}), /write "TAKEAWAY:" followed by one sentence/);
});

test("text not yet cut can be heard as even passages, and they go as the text is cut", async () => {
  const units = Array.from({ length: 20 }, (_, index) => `Unit ${index} begins here and goes on for a good while longer than seventy characters so that it must be trimmed. More.`);
  const rough = roughOf({ cutTo: 6, units: 20 }, units);
  assert.deepEqual(rough.map((item) => [item.n, item.from, item.to]), [[0, 6, 11], [1, 12, 17], [2, 18, 19]]);
  assert.ok(rough[0]?.title.endsWith("…") && !/\s…$/.test(rough[0]?.title ?? "") && (rough[0]?.title.length ?? 99) <= 70);
  assert.ok((rough[0]?.seconds ?? 0) > 20);
  assert.deepEqual(roughOf({ cutTo: null, units: 20 }, units), []);
  assert.deepEqual(roughOf({ cutTo: 0, units: 0 }, []), []);
  const detail = detailOf(workWith({ cutTo: 12, units: 20, stories: [story(0)] }), 0, units) as { rough: unknown[]; stories: { originalSeconds: number }[] };
  assert.equal(detail.rough.length, 2);
  assert.ok((detail.stories[0]?.originalSeconds ?? 0) > 0);
});

test("a work has one length, with the stories not yet told guessed from those that are", () => {
  const told = { ...story(0, "word ".repeat(260).trim()), chars: 4_000, seconds: 100 };
  const untold = { ...story(1), chars: 8_000 };
  const lengths = lengthsOf({ stories: [told, untold], chars: 12_000, cutTo: null, units: 30 });
  assert.equal(lengths.retoldSeconds, 300);
  assert.equal(lengths.retoldEstimated, true);
  assert.equal(lengths.originalSeconds, Math.round(12_000 / 15.2));
  assert.equal(lengthsOf({ stories: [told], chars: 4_000, cutTo: null, units: 10 }).retoldEstimated, false);
  // Text still uncut is counted too, so the total does not jump when it is cut.
  assert.ok(lengthsOf({ stories: [told], chars: 8_000, cutTo: 10, units: 20 }).retoldSeconds > 150);
  const summary = summaryOf(workWith({ status: "writing", cutTo: null, stories: [told, untold] }));
  assert.equal(summary.retoldSeconds, 300);
});

test("a title comes from the file's own data when it is a real one, else a heading, else its name", () => {
  assert.equal(titleFromName("the-polyester-prince.pdf"), "The Polyester Prince");
  assert.equal(titleFromName("spin_selling_by_neil_rackham.epub"), "Spin Selling by Neil Rackham");
  assert.equal(titleFromName("Never Split the Difference.pdf"), "Never Split the Difference");
  assert.equal(titleFromName("1706.03762"), "1706.03762");
  assert.equal(saneTitle("The Challenger Sale"), true);
  for (const bad of ["Microsoft Word - draft3.docx", "untitled", "book_final_v2", "1706", "x", "9781591847786.indd"]) assert.equal(saneTitle(bad), false, bad);
  assert.equal(headingIn("Discovery Calls: A Primer\n\nMost calls fail in the first two minutes."), "Discovery Calls: A Primer");
  assert.equal(headingIn("# How to Ask\n\nText."), "How to Ask");
  assert.equal(headingIn("Most calls fail in the first two minutes. Here is why."), "");
});

test("a work can be renamed, a passage read by its units, and a text names itself by its heading", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  try {
    const added = await addFile("primer.txt", Buffer.from(`Discovery Calls: A Primer\n\n${Array.from({ length: 12 }, () => sentence.repeat(6)).join("\n\n")}`), root);
    assert.equal(added.title, "Primer");
    const read = await settled(added.id, root, (work) => work.status !== "reading");
    assert.equal(read.title, "Discovery Calls: A Primer");
    const text = await readPassageRange(added.id, 0, 1, root);
    assert.ok(text && text.length > 400);
    assert.equal(await readPassageRange(added.id, 5_000, 5_001, root), undefined);
    assert.equal(await readPassageRange(added.id, 3, 1, root), undefined);
    const renamed = await renameWork(added.id, { title: "  Discovery   calls ", author: "A. Seller" }, root);
    assert.equal(renamed.title, "Discovery calls");
    assert.equal(renamed.author, "A. Seller");
    assert.equal((await renameWork(added.id, { author: "" }, root)).author, undefined);
    await assert.rejects(renameWork(added.id, { title: " " }, root), /empty/);
    await assert.rejects(renameWork("not-there", { title: "X" }, root), /not in your library/);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 50));
    await rm(root, { recursive: true, force: true });
  }
});

test("a part is asked about once all its stories are told, and the answer is kept only where it can be used", () => {
  const told = (index: number) => story(index, `Telling ${index}.`);
  const parts = [
    { title: "One", about: "", first: 0, last: 2 },
    { title: "Two", about: "", first: 3, last: 5 },
  ];
  const work = workWith({ status: "writing", cutTo: null, stories: [told(0), told(1), told(2), told(3), story(4), told(5)], parts });
  assert.deepEqual(studyGroups(work).map((group) => [group.part, group.first, group.last]), [[0, 0, 2], [1, 3, 5]]);
  assert.equal(nextStudy(work)?.part, 0);
  // The second part still has a story to tell, so it waits; a part already asked about is passed over.
  assert.equal(nextStudy({ ...work, parts: [{ ...parts[0]!, studied: 2 }, parts[1]!] }), undefined);
  assert.equal(nextStudy({ ...work, cutTo: 40 }), undefined);
  assert.equal(nextStudy(work, -1), undefined);
  // A short work with no parts is one group; a long one with no parts has none.
  assert.deepEqual(studyGroups(workWith({ cutTo: null, stories: [told(0), told(1)] })), [{ part: -1, first: 0, last: 1 }]);
  assert.deepEqual(studyGroups(workWith({ cutTo: null, stories: Array.from({ length: 30 }, (_, index) => told(index)) })), []);

  const group = { part: 0, first: 0, last: 2 };
  const prompt = studyPrompt(work, [told(0), { ...told(1), takeaway: "Kept.", tv: 2 }, told(2)], group);
  assert.match(prompt, /\[0\]\* S0\nTelling 0\./);
  assert.match(prompt, /\[1\] S1\n/);
  assert.match(prompt, /"takeaways"/);
  assert.doesNotMatch(prompt, /\byou should\b/i);
  assert.doesNotMatch(studyPrompt(work, [0, 1, 2].map((index) => ({ ...told(index), takeaway: "Kept.", tv: 2 })), group), /"takeaways"/);

  const found = parseStudy(
    'Here: {"takeaways":[{"story":0,"line":"\u201cLicences, not factories, were the scarce asset.\u201d"},{"story":9,"line":"Outside the part, so left out."},{"story":1,"line":"short"}],' +
      '"questions":[{"q":"Why did licences matter more than factories?","a":"Supply was capped by the state, so the permit set the profit.","story":1},' +
      '{"question":"What made the yarn trade profitable?","answer":"Import entitlements could be sold on at a premium.","story":7},' +
      '{"q":"Why did licences matter more than factories?","a":"A repeat.","story":2},{"q":"Too thin?","a":"No.","story":0}]}',
    group,
  );
  assert.deepEqual([...(found?.takeaways ?? [])], [[0, "Licences, not factories, were the scarce asset."]]);
  assert.deepEqual(found?.questions.map((item) => item.story), [1, 0]);
  assert.equal(found?.questions[1]?.a, "Import entitlements could be sold on at a premium.");
  assert.equal(parseStudy("no json here", group), undefined);
  assert.equal(parseStudy('{"questions":[]}', group), undefined);
});

test("the time left counts down, and the stages are named in order", () => {
  assert.equal(steadyLeft(undefined, 300, 0), 300);
  // Ten seconds on, a slightly higher figure is noise: the count given before carries on down.
  assert.equal(steadyLeft({ at: 0, seconds: 300 }, 310, 10_000), 290);
  assert.equal(steadyLeft({ at: 0, seconds: 300 }, 200, 10_000), 200);
  // A real rise is shown.
  assert.equal(steadyLeft({ at: 0, seconds: 300 }, 600, 10_000), 600);
  // It does not sit at nothing while work remains.
  assert.equal(steadyLeft({ at: 0, seconds: 30 }, 40, 60_000), 20);
  assert.equal(median([5, 1, 9]), 5);
  assert.equal(median([4, 2]), 3);
  assert.equal(median([]), undefined);

  const ok = { state: "ok" };
  const running = workWith({ status: "writing", cutTo: null, stories: [story(0, "a"), story(1), story(2), story(3)], outlined: true });
  const early = progressOf(running, 0, ok, { cut: [20_000], write: [30_000] });
  assert.equal(early.secondsLeft, undefined);
  assert.equal(early.estimating, true);
  // Three stories to tell and one set of questions, at the middle call's pace.
  const later = progressOf({ ...running, id: "w-later" }, 0, ok, { cut: [20_000], write: [30_000, 50_000, 40_000] });
  assert.equal(later.secondsLeft, 160);
  assert.deepEqual(stagesOf(running).map((stage) => [stage.name, stage.state]), [["File read", "done"], ["Finding the stories", "done"], ["Retelling 1 of 4", "doing"], ["Questions", "todo"]]);
  assert.deepEqual(stagesOf(workWith({ status: "cutting", cutTo: 200 })).map((stage) => stage.state), ["done", "doing", "todo", "todo"]);
  assert.equal(stagesOf(workWith({ status: "cutting", cutTo: 200 }))[1]?.name, "Finding the stories 25%");
});

test("getting the text is named by what it is, and says when it is slow", () => {
  const video = workWith({ id: "w-video", kind: "video", origin: "https://youtu.be/dQw4w9WgXcQ", status: "reading", units: 0 });
  assert.equal(progressOf(video, 1_000).detail, "Getting the transcript");
  assert.equal(progressOf(video, 1_000).slow, undefined);
  assert.equal(progressOf(video, 20_000).detail, "Getting the transcript. This is taking longer than usual.");
  assert.equal(progressOf(video, 20_000).slow, true);
  assert.deepEqual(stagesOf(video)[0], { name: "Getting the transcript", state: "doing" });
  const read = { ...video, status: "cutting" as const, units: 40 };
  assert.deepEqual(stagesOf(read)[0], { name: "Transcript ready", state: "done" });
  assert.equal(progressOf(read, 0, { state: "ok" }).detail, "Transcript ready. Finding the stories in it");
  assert.equal(readingStep({ kind: "article", origin: "https://a.example/p" }).doing, "Getting the page");
  assert.equal(readingStep({ kind: "file", origin: "notes.txt" }).doing, "Reading the file");
  assert.equal(readingStep({ kind: "file", origin: "https://a.example/p" }).doing, "Reading the text");
});

test("a video is named by its page's title, without the site's name", () => {
  assert.equal(videoPageTitle("(3) How bridges stand - YouTube"), "How bridges stand");
  assert.equal(videoPageTitle("YouTube"), "");
  assert.equal(videoPageTitle(""), "");
});

test("something that could not be read is read again on a second try", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  try {
    const added = await addFile("note.txt", Buffer.from("Too short."), root);
    const failed = await settled(added.id, root, (work) => work.status === "error");
    assert.equal(failed.error, "That file has no text in it.");
    // The file is still there for the next try, which finds more in it this time.
    await writeFile(path.join(root, "library", added.id, "source.txt"), sentence.repeat(20));
    const again = await resumeWork(added.id, root);
    assert.equal(again.status, "reading");
    assert.equal(again.error, undefined);
    const read = await settled(added.id, root, (work) => work.status === "original");
    assert.ok(read.units > 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("nothing is asked of the model until Retell is pressed, and turning it off stops what is under way", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  const before = { dir: process.env.HELLO_AGENT_DIR, ...seams };
  process.env.HELLO_AGENT_DIR = root;
  let calls = 0;
  let stopAt = 0;
  seams.wait = 1;
  seams.ask = async ({ prompt }) => {
    calls += 1;
    if (calls === stopAt) await setRetelling("none", root);
    const window = /in numbered units (\d+) to (\d+)\./.exec(prompt);
    if (window) {
      const stories = [];
      for (let from = Number(window[1]); from <= Number(window[2]); from += 5) stories.push({ from, to: Math.min(Number(window[2]), from + 4), title: `From ${from}`, about: "What it is." });
      return JSON.stringify({ stories, open: null });
    }
    return /Retell all of it/.test(prompt) ? "Told.\nTAKEAWAY: The fox always clears the dog." : "{}";
  };
  try {
    const added = await addFile("resting.txt", Buffer.from(Array.from({ length: 30 }, () => sentence.repeat(8)).join("\n\n")), root);
    const resting = await settled(added.id, root, (work) => work.status !== "reading");
    assert.equal(resting.status, "original");
    assert.match(progressOf(resting).detail, /plays in its original words/);
    const summary = summaryOf(resting) as { passages: number; retell: { calls: number } };
    assert.equal(summary.passages, roughOf(resting, Array.from({ length: resting.units }, () => "x")).length);
    assert.ok(summary.retell.calls > 0);
    // Asking for it to carry on is not asking for it to be retold.
    assert.equal((await resumeWork(added.id, root)).status, "original");
    assert.equal(calls, 0);

    // The text is cut, then outlined, then told. The setting is turned off while the first telling is out: that answer is kept, and no other is asked for.
    stopAt = 3;
    await retellWork(added.id, root);
    const stopped = await settled(added.id, root, (work) => work.status === "original" && work.stories.filter((item) => item.spoken).length === 1);
    assert.equal(calls, 3);
    assert.ok(stopped.stories.length > 3);
    await wantStory(added.id, 3, root);
    await assert.rejects(retellWork(added.id, root), /off in Settings/);
    assert.equal(calls, 3);

    // Choosing "only what I choose" starts nothing by itself that was not chosen, and Retell goes on from where it was.
    await setRetelling("chosen", root);
    await retellWork(added.id, root);
    const ready = await settled(added.id, root, (work) => work.status === "ready");
    assert.ok(ready.stories.every((item) => item.spoken === "Told."));
  } finally {
    Object.assign(seams, { ask: before.ask, wait: before.wait });
    if (before.dir === undefined) delete process.env.HELLO_AGENT_DIR;
    else process.env.HELLO_AGENT_DIR = before.dir;
    await rm(root, { recursive: true, force: true });
  }
});

test("the estimate counts all of the text being told", () => {
  // A book of 616,420 characters was cut into 142 stories. All of it is read twice and told at about its own length.
  const book = retellEstimate({ stories: [], chars: 616_420, cutTo: 0, units: 806 });
  assert.ok(book.calls > 150 && book.calls < 210, `${book.calls} calls`);
  assert.ok(book.tokens > 800_000 && book.tokens < 1_050_000, `${book.tokens} tokens`);
  const article = retellEstimate({ stories: [], chars: 15_833, cutTo: 0, units: 23 });
  assert.ok(article.calls >= 5 && article.calls <= 9, `${article.calls} calls`);
  assert.ok(article.tokens > 18_000 && article.tokens < 30_000, `${article.tokens} tokens`);
  // A story longer than one pass takes more than one call.
  const long = { ...story(0), chars: 30_000 };
  assert.equal(retellEstimate({ stories: [long], chars: 30_000, cutTo: null, units: 40 }).calls, 4);
});

test("an article joins the daily issue whole, and a book does not", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  try {
    const short = await addFile("note.txt", Buffer.from(sentence.repeat(100)), root);
    await settled(short.id, root, (work) => work.status === "original");
    const post = await issuePost(short.id, root);
    assert.ok(post.text.length > 9_000);
    const book = await addFile("book.txt", Buffer.from(sentence.repeat(700)), root);
    await settled(book.id, root, (work) => work.status === "original");
    await assert.rejects(issuePost(book.id, root), /too long/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("two things added at once under one name are two works", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-library-"));
  try {
    const [one, two] = await Promise.all([addFile("note.txt", Buffer.from(sentence), root), addFile("note.txt", Buffer.from(sentence), root)]);
    assert.notEqual(one.id, two.id);
    await Promise.all([one, two].map((work) => settled(work.id, root, (now) => now.status !== "reading")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an address saved again is known however it is written", () => {
  assert.equal(sameAddressKey("https://www.paulgraham.com/greatwork.html"), sameAddressKey("http://paulgraham.com/greatwork.html/#top"));
  assert.equal(sameAddressKey("https://example.com/a?utm_source=x&id=3"), sameAddressKey("https://example.com/a?id=3"));
  assert.equal(sameAddressKey("https://youtu.be/dQw4w9WgXcQ"), sameAddressKey("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30"));
  assert.equal(sameAddressKey("https://twitter.com/a/status/1"), sameAddressKey("https://x.com/a/status/1"));
  assert.notEqual(sameAddressKey("https://example.com/a?id=3"), sameAddressKey("https://example.com/a?id=4"));
});

test("an X post's page keeps only what was written", () => {
  const page =
    "Relevant people Andrej Karpathy @ karpathy Follow What’s happening Show more Terms · Privacy · Cookies · Accessibility · Ads Info · More © 2026 X Corp. Andrej Karpathy @karpathy The hottest new programming language is English 8:14 PM · Jan 24, 2023 · 12.9M Views 2.2K 10K 72K 7.1K Andrej Karpathy @karpathy Feb 19, 2023 This tweet went wide, thought I'd post some of the recent supporting articles. View media 25 93 647 217K";
  const text = postText(page);
  assert.match(text, /The hottest new programming language is English/);
  assert.match(text, /This tweet went wide/);
  assert.doesNotMatch(text, /X Corp|Views|View media|2\.2K|217K|Relevant people|Feb 19/);
  const loggedOut = postText(
    'Post Log in Sign up Post Log in Sign up Andrej Karpathy on X: "The hottest new programming language is English" Conversation Andrej Karpathy @karpathy The hottest new programming language is English · 12.9M Views Log in or sign up for X See what’s happening and join the conversation Continue with phone Continue with Apple Continue with Google or Log in with username or email Andrej Karpathy @karpathy Feb 19, 2023 This tweet went wide.',
  );
  assert.match(loggedOut, /The hottest new programming language is English/);
  assert.match(loggedOut, /This tweet went wide/);
  assert.doesNotMatch(loggedOut, /Log in|Sign up|Conversation|Views|on X:|Continue with/);
});
