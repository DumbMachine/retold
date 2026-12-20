import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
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
  storyPrompt,
  storyRoom,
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
  assert.match(prompt, /- Competitors: What rival products shipped\./);
  assert.match(prompt, /0\. \[tc\] \(blurb\) Told/);
});

test("something of the library is told from all of it, and a post from how it begins", () => {
  const text = `${"a".repeat(20_000)}THE END`;
  const post = { feed: "", feedName: "A", key: "k", title: "T", text };
  const pick = { title: "T", items: [0], why: "" };
  assert.match(storyPrompt(book, industry, pick, [{ ...post, whole: true }]), /THE END/);
  assert.doesNotMatch(storyPrompt(book, industry, pick, [post]), /THE END/);
});

test("a story is as long as its posts have something to tell", () => {
  const post = (chars: number) => ({ feed: "a", feedName: "A", key: "k", title: "T", text: "a".repeat(chars) });
  const pick = { title: "T", items: [0], why: "" };
  assert.match(storyPrompt(book, industry, pick, [post(220)]), /only a line or two[^]*Write 42 to 70 words/);
  const full = storyPrompt(book, { ...industry, depth: "brief" }, pick, [post(6_300)]);
  assert.match(full, /This is not a summary[^]*Write 216 to 360 words/);
  // Two posts about one event are told from both.
  assert.match(storyPrompt(book, { ...industry, depth: "brief" }, { ...pick, items: [0, 1] }, [post(1_500), post(1_500)]), /Write 156 to 260 words/);
  for (const chars of [0, 1_000, 4_000, 40_000]) assert.ok(storyRoom(chars, "deep").most >= storyRoom(chars, "brief").most);
  assert.match(triagePrompt(book, industry, [post(220), post(6_300)]), /0\. \[a\] \(blurb\) T[^]*1\. \[a\] T/);
});

test("no prompt is told who the listener is, and a story is told without a lesson for them", () => {
  const candidates = gatherCandidates(feeds(), new Set(), now);
  const styled = { ...book, style: "Numbers first." };
  const story = storyPrompt(styled, rivals, { title: "x", items: [2], why: "" }, candidates);
  assert.match(story, /How stories are told here: Numbers first\./);
  assert.match(story, /Never address the listener/);
  for (const prompt of [story, storyPrompt(styled, industry, { title: "x", items: [0], why: "" }, candidates), edgesPrompt(styled, "Too long.", {}), filePrompt(styled, { name: "Zapier", titles: [] })]) {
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
