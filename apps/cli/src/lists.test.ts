import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { appendTracks, createList, listLists, readList, removeList, secondsOf, trackForItem, trackFrom, updateList } from "./lists.ts";

const post = { feedId: "blog", index: 3, title: "A post", spoken: "One two three. <b>Four</b> five.", feedName: "Blog", href: "/feed/blog/3" };
const story = { feedId: "lib:a-book", index: 0, title: "A story", spoken: "It began.", feedName: "A Book" };

async function withRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "lists-"));
  try {
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("a track is kept as the player needs it, with its text cut to what one recording holds", () => {
  const kept = trackFrom({ ...post, extra: "dropped", spoken: `${"A sentence. ".repeat(3_000)}` });
  assert.equal(kept?.feedId, "blog");
  assert.equal(kept?.href, "/feed/blog/3");
  assert.ok((kept?.spoken.length ?? 0) <= 20_000);
  assert.equal("extra" in (kept ?? {}), false);
  assert.equal(trackFrom(post)?.spoken, "One two three. Four five.");
  assert.equal(trackFrom(post)?.seconds, secondsOf("One two three. Four five."));
  assert.equal(trackFrom({ ...post, spoken: "  " }), undefined);
  assert.equal(trackFrom({ ...post, index: -1 }), undefined);
  assert.equal(trackFrom({ title: "No place" }), undefined);
});

test("a playlist is made, filled without repeats, reordered, renamed and removed", async () => {
  await withRoot(async (root) => {
    const made = await createList({ name: "  Sales   books ", description: "What to hear this week." }, root);
    assert.equal(made.id, "sales-books");
    assert.equal(made.name, "Sales books");
    assert.equal((await createList({ name: "Sales books" }, root)).id, "sales-books-2");
    await assert.rejects(createList({ name: " " }, root), /needs a name/);

    assert.equal((await appendTracks("sales-books", [post, story], root)).added, 2);
    const again = await appendTracks("sales-books", [post, { ...post, index: 4, title: "Another" }], root);
    assert.equal(again.added, 1);
    assert.deepEqual(again.list.tracks.map((track) => track.title), ["A post", "A story", "Another"]);
    await assert.rejects(appendTracks("nope", post, root), /Unknown playlist/);
    await assert.rejects(appendTracks("sales-books", { title: "x" }, root), /needs feedId/);

    const reordered = await updateList("sales-books", { name: "This week", tracks: [story, post] }, root);
    assert.equal(reordered.name, "This week");
    assert.equal(reordered.description, "What to hear this week.");
    assert.deepEqual(reordered.tracks.map((track) => track.title), ["A story", "A post"]);
    assert.equal((await updateList("sales-books", { description: "" }, root)).description, undefined);

    const summaries = await listLists(root);
    assert.deepEqual(summaries.map((item) => item.id), ["sales-books", "sales-books-2"]);
    assert.equal(summaries[0]?.count, 2);
    assert.deepEqual(summaries[0]?.titles, ["A story", "A post"]);
    assert.ok((summaries[0]?.seconds ?? 0) > 0);

    assert.equal((await removeList("sales-books-2", root)).name, "Sales books");
    assert.equal(await readList("sales-books-2", root), undefined);
    const file = JSON.parse(await readFile(path.join(root, "lists.json"), "utf8")) as { lists: unknown[] };
    assert.equal(file.lists.length, 1);
  });
});

test("changes made at the same moment are all kept", async () => {
  await withRoot(async (root) => {
    await createList({ name: "Many" }, root);
    await Promise.all(Array.from({ length: 12 }, (_, index) => appendTracks("many", { ...post, index, title: `Post ${index}` }, root)));
    assert.equal((await readList("many", root))?.tracks.length, 12);
  });
});

test("a piece the agent wrote belongs to its playlist and keeps its own number", async () => {
  await withRoot(async (root) => {
    await createList({ name: "Rates" }, root);
    const first = await trackForItem("rates", { kind: "piece", title: "Part one", text: "**What** a rate is.\n\n# It is a price.", sources: [{ title: "A page", url: "https://example.com/a" }, { title: "Bad", url: "javascript:1" }] }, root);
    assert.deepEqual(
      { feedId: first.feedId, index: first.index, spoken: first.spoken, feedName: first.feedName, href: first.href },
      { feedId: "list:rates", index: 0, spoken: "What a rate is. It is a price.", feedName: "Rates", href: "/list/rates" },
    );
    assert.deepEqual(first.sources, [{ title: "A page", url: "https://example.com/a" }, { title: "Bad" }]);
    await appendTracks("rates", first, root);
    await appendTracks("rates", post, root);
    const second = await trackForItem("rates", { kind: "piece", title: "Part two", text: "Who sets it." }, root);
    assert.equal(second.index, 1);
    await assert.rejects(trackForItem("rates", { kind: "story", work: "no-such-book", story: 1 }, root), /nothing in the library/);
  });
});
