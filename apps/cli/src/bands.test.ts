import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  applyEdges,
  bookFrom,
  canUndo,
  filePrompt,
  EVERYTHING,
  edgesPrompt,
  gatherCandidates,
  listBands,
  removeSection,
  saveSection,
  sectionsOf,
  storyLimit,
  storyTelling,
  dayKey,
  readDay,
  runDueBands,
  seams,
  updateBrief,
  parseFiling,
  parsePicks,
  plainPicks,
  readBook,
  saveBook,
  storyFrom,
  triagePrompt,
  undoEdges,
  type Band,
  type BandBook,
} from "./bands.ts";
import { emptyStoredFeed, writeStoredFeed } from "./feed-store.ts";
import { passesOf, tellPrompt } from "./telling.ts";

const promptsOf = (...args: Parameters<typeof storyTelling>) => {
  const job = storyTelling(...args);
  const passes = passesOf(job.sources);
  return passes.map((_, at) => tellPrompt(job, passes, at, "Told."));
};

const industry: Band = { id: "industry", name: "Industry", is: "Enterprise AI platforms.", isNot: "Funding rounds.", depth: "brief", feeds: ["tc"] };
const rivals: Band = { id: "rivals", name: "Competitors", is: "What rival products shipped.", isNot: "", depth: "deep", feeds: ["zap"] };
const book: BandBook = { about: "I run an agent platform.", style: "", bands: [industry, rivals] };
const now = Date.parse("2026-12-13T12:00:00Z");

function feeds() {
  return [
    {
      id: "tc",
      name: "TechCrunch",
      document: {
        id: "tc",
        name: "TechCrunch",
        description: "",
        title: "TechCrunch",
        items: [
          { title: "Old", link: "https://tc/old", publishedAt: "2026-12-01T00:00:00Z" },
          { title: "Fresh", link: "https://tc/fresh", publishedAt: "2026-12-13T08:00:00Z", body: "A  long\nbody." },
          { title: "Told", link: "https://tc/told", publishedAt: "2026-12-13T09:00:00Z" },
        ],
      },
    },
    {
      id: "zap",
      name: "Zapier",
      document: {
        id: "zap",
        name: "Zapier",
        description: "",
        title: "Zapier",
        items: [
          { title: "Agents launch", link: "https://zap/agents", publishedAt: "2026-12-12T08:00:00Z", summary: "New agents." },
          { title: "No date 1" },
          { title: "No date 2" },
          { title: "No date 3" },
          { title: "No date 4" },
        ],
      },
    },
    { id: "empty", name: "Empty", document: null },
  ];
}

test("candidates are the recent posts nobody has been told, newest first", () => {
  const found = gatherCandidates(feeds(), new Set(["https://tc/told"]), now);
  assert.deepEqual(
    found.map((item) => item.title),
    ["Fresh", "Agents launch", "No date 1", "No date 2", "No date 3"],
  );
  assert.equal(found[0]?.text, "A long body.");
  assert.equal(found[1]?.feedName, "Zapier");
});

test("the triage prompt carries the edges and the other sections, and never who is listening", () => {
  const prompt = triagePrompt(book, industry, gatherCandidates(feeds(), new Set(), now));
  assert.doesNotMatch(prompt, /I run an agent platform/);
  assert.match(prompt, /It is not: Funding rounds\./);
  assert.match(prompt, /a roundup that covers many things is never joined to a post about one of them/);
  assert.match(prompt, /- Competitors: What rival products shipped\./);
  assert.match(prompt, /0\. \[tc\] \(blurb\) Told/);
});

test("a story is told from all of every post it was picked from", () => {
  const post = (name: string, chars: number) => ({ feed: name, feedName: name, key: name, title: `Post ${name}`, text: `${`Start of ${name}. `}${"It went on and on. ".repeat(chars / 19)}END OF ${name}.` });
  const pick = { title: "T", items: [0, 1], why: "" };
  const prompts = promptsOf(book, pick, [post("short", 2_000), post("long", 40_000)]);
  assert.ok(prompts.length > 1);
  assert.match(prompts.join("\n"), /END OF long/);
  assert.match(prompts.join("\n"), /END OF short/);
  assert.match(promptsOf(book, { ...pick, items: [0] }, [{ ...post("HN", 700), link: "https://www.example.org/a" }])[0] ?? "", /From HN, the page is on example\.org: Post HN/);
  // The fullest post leads and the other adds to it. No prompt gives a number of words to keep to.
  assert.match(prompts[0] ?? "", /Start of long/);
  assert.match(prompts[0] ?? "", /more than one report on the same event/);
  for (const prompt of prompts) assert.doesNotMatch(prompt, /Write \d+|\d+ words/);
  const blurb = { feed: "a", feedName: "A", key: "k", title: "T", text: "One line." };
  assert.match(promptsOf(book, { ...pick, items: [0] }, [blurb])[0] ?? "", /only a line or two here/);
  assert.match(triagePrompt(book, industry, [blurb, post("long", 6_300)]), /0\. \[a\] \(blurb\) T[^]*1\. \[long\] Post long/);
});

test("no prompt is told who the listener is, and a story is told without a lesson for them", () => {
  const candidates = gatherCandidates(feeds(), new Set(), now);
  const styled = { ...book, style: "Numbers first." };
  const story = promptsOf(styled, { title: "x", items: [2], why: "" }, candidates)[0] ?? "";
  assert.match(story, /How stories are told here: Numbers first\./);
  assert.match(story, /never address them/);
  for (const prompt of [story, promptsOf(styled, { title: "x", items: [0], why: "" }, candidates)[0] ?? "", edgesPrompt(styled, "Too long.", {}), filePrompt(styled, { name: "Zapier", titles: [] })]) {
    assert.doesNotMatch(prompt, /I run an agent platform|Listener:|The reader:|listener's position|matters to the listener/);
  }
});

test("a source filed under no section is read under the implicit one, which is never saved or changed", async () => {
  assert.deepEqual(sectionsOf(book, ["tc", "zap"]), [industry, rivals]);
  const all = sectionsOf(book, ["tc", "zap", "blog", "news"]);
  assert.deepEqual(all.map((section) => section.id), ["industry", "rivals", EVERYTHING]);
  assert.deepEqual(all[2]?.feeds, ["blog", "news"]);
  assert.equal(all[2]?.implicit, true);
  assert.equal(storyLimit(all[2]!), 8);
  const alone = sectionsOf({ about: "", style: "", bands: [] }, ["blog"]);
  assert.deepEqual(alone.map((section) => [section.id, section.name]), [[EVERYTHING, "From your feeds"]]);
  assert.deepEqual(sectionsOf({ about: "", style: "", bands: [] }, []), []);
  // An implicit section sent back by a page is dropped, not saved.
  assert.deepEqual(bookFrom({ bands: [industry, all[2]] })?.bands, [industry]);
  const root = await mkdtemp(path.join(tmpdir(), "bands-"));
  try {
    await saveBook(book, root);
    await assert.rejects(saveSection({ id: EVERYTHING, name: "Mine" }, root), /cannot be changed/);
    await assert.rejects(removeSection(EVERYTHING, root), /goes away by itself/);
    assert.equal((await saveSection({ name: "Everything" }, root)).id, "everything-2");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("who the listener is is neither kept by a change to the brief nor sent to a page", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "bands-"));
  try {
    await saveBook(book, root);
    const next = await updateBrief({ about: "A founder of something.", style: "Short." }, root);
    assert.equal(next.style, "Short.");
    assert.equal(next.about, "I run an agent platform.");
    assert.equal((await listBands(root)).about, "");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("picks keep only posts that exist, once each, up to the limit", () => {
  const answer = 'Here you go:\n```json\n{"stories":[{"title":"A","items":[0,9],"why":"w"},{"title":"B","items":[0]},{"title":"C","items":[1,2]}]}\n```';
  assert.deepEqual(parsePicks(answer, 3, 6), [
    { title: "A", items: [0], why: "w" },
    { title: "C", items: [1, 2], why: "" },
  ]);
  assert.deepEqual(parsePicks('{"stories":[]}', 3, 6), []);
  assert.equal(parsePicks("no json here", 3, 6), undefined);
});

test("with no model a band plays the newest posts from its own feeds", () => {
  const candidates = gatherCandidates(feeds(), new Set(), now);
  assert.deepEqual(
    plainPicks(industry, candidates).map((pick) => pick.title),
    ["Told", "Fresh"],
  );
  assert.equal(plainPicks(rivals, candidates).length, 3);
});

test("a story takes its title from the first line and its sources from the pick", () => {
  const candidates = gatherCandidates(feeds(), new Set(), now);
  const story = storyFrom("**Zapier ships agents**\n\nZapier says its agents are out. *Really.*", { title: "x", items: [2], why: "A rival." }, candidates);
  assert.equal(story?.title, "Zapier ships agents");
  assert.equal(story?.spoken, "Zapier says its agents are out. Really.");
  assert.deepEqual(story?.sources, [{ title: "Agents launch", url: "https://zap/agents", publishedAt: "2026-12-12T08:00:00Z", feed: "zap", feedName: "Zapier" }]);
  assert.equal(storyFrom("   ", { title: "x", items: [2], why: "" }, candidates), undefined);
});

test("moving an edge changes only the bands the answer names", () => {
  const next = applyEdges(book, '{"reply":"Moved.","bands":[{"id":"industry","is":"Enterprise AI platforms.","isNot":"Funding rounds. Consumer chatbots."}]}');
  assert.equal(next?.reply, "Moved.");
  assert.equal(next?.book.bands[0]?.isNot, "Funding rounds. Consumer chatbots.");
  assert.deepEqual(next?.book.bands[1], rivals);
  assert.equal(applyEdges(book, '{"reply":"Nothing.","bands":[]}'), undefined);
});

test("a book is refused when a band has no id, and saving keeps one step of undo", async () => {
  assert.equal(bookFrom({ bands: [{ name: "No id" }] }), undefined);
  const root = await mkdtemp(path.join(tmpdir(), "bands-"));
  try {
    await saveBook(book, root);
    assert.equal(await canUndo(root), false);
    await saveBook({ ...book, bands: [{ ...industry, isNot: "Everything." }, rivals] }, root);
    assert.equal((await readBook(root)).bands[0]?.isNot, "Everything.");
    assert.equal(await canUndo(root), true);
    assert.equal((await undoEdges(root)).bands[0]?.isNot, "Funding rounds.");
    assert.equal(await canUndo(root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a followed source is filed only under a section the reader has", () => {
  const prompt = filePrompt(book, { name: "Zapier", description: "Automation news.", titles: ["Zapier ships agents"] });
  assert.match(prompt, /rivals \(Competitors\)/);
  assert.match(prompt, /Zapier ships agents/);
  assert.deepEqual(parseFiling('Here: {"section":"rivals","why":"It is a rival product."}', book), { section: "rivals", why: "It is a rival product." });
  assert.deepEqual(parseFiling('{"section":null,"why":"Too general."}', book), { section: null, why: "Too general." });
  assert.equal(parseFiling('{"section":"sports","why":"x"}', book), undefined);
  assert.equal(parseFiling("no json", book), undefined);
});

test("an issue that stops partway goes on from the story it stopped at", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-bands-"));
  const before = { dir: process.env.HELLO_AGENT_DIR, ...seams };
  process.env.HELLO_AGENT_DIR = root;
  const told: string[] = [];
  let picked = 0;
  let down = true;
  Object.assign(seams, {
    waits: [],
    ask: async ({ prompt }: { prompt: string }) => {
      if (/^Section:/.test(prompt)) {
        picked += 1;
        return JSON.stringify({ stories: [0, 1, 2].map((item) => ({ title: `S${item}`, items: [item], why: "New." })) });
      }
      const name = /: (Post \d)\n/.exec(prompt)?.[1] ?? "?";
      if (down && told.length === 1) throw new Error("The agent did not answer (rate limit)");
      told.push(name);
      return `${name}\n\nThe story of ${name}.`;
    },
  });
  const day = dayKey();
  const settled = async () => {
    for (let tries = 0; tries < 200; tries += 1) {
      const made = await readDay("everything", day, root);
      if (made && made.status !== "running") return made;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error("the section did not settle");
  };
  try {
    await writeFile(path.join(root, "feeds.json"), JSON.stringify({ feeds: [{ id: "blog", name: "Blog", url: "https://blog.example/feed", description: "" }] }));
    const items = [1, 2, 3].map((at) => ({ title: `Post ${at}`, publishedAt: new Date(Date.now() - at * 60_000).toISOString(), body: "It happened, and then it went on happening. ".repeat(40) }));
    await writeStoredFeed("blog", { ...emptyStoredFeed(), checkedAt: Date.now(), document: { id: "blog", name: "Blog", description: "", title: "Blog", items } }, root);
    await runDueBands();
    const stopped = await settled();
    assert.deepEqual([stopped.status, stopped.away, stopped.stories.map((story) => story.title)], ["error", true, ["Post 1"]]);
    down = false;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await runDueBands();
    await new Promise((resolve) => setTimeout(resolve, 60));
    const done = await settled();
    assert.deepEqual([done.status, done.read, done.stories.map((story) => story.title)], ["ready", 3, ["Post 1", "Post 2", "Post 3"]]);
    // Chosen once, and no story told twice.
    assert.equal(picked, 1);
    assert.deepEqual(told, ["Post 1", "Post 2", "Post 3"]);
  } finally {
    Object.assign(seams, { ask: before.ask, waits: before.waits });
    if (before.dir === undefined) delete process.env.HELLO_AGENT_DIR;
    else process.env.HELLO_AGENT_DIR = before.dir;
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
