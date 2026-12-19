import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import {
  algorithmsDue,
  capArticle,
  parseArticle,
  keepMorning,
  listAlgorithms,
  publishPlaylist,
  readPlaylist,
  renderArticle,
  saveAlgorithm,
  todayKey,
  spokenFromMarkdown,
  startPlaylist,
  sweepInterrupted,
} from "./playlists.ts";

test("an article file keeps the prompt and the sources in the frontmatter", () => {
  const file = renderArticle(
    {
      title: "Anthropic vs OpenAI",
      prompt: "My daily anthropic vs openai model brief.",
      createdAt: "2026-11-04T12:00:00.000Z",
      algorithmId: "anthropic-vs-openai",
      chatId: 4,
      sources: [{ title: "Hacker News", url: "https://news.ycombinator.com/", feed: "hn", index: 1 }],
    },
    "Anthropic shipped a new model.\n\nOpenAI's last note is [here](https://openai.com/post).",
  );
  const parsed = parseArticle(file);
  if (!parsed) throw new Error("did not parse");
  if (parsed.meta.title !== "Anthropic vs OpenAI") throw new Error(parsed.meta.title);
  if (parsed.meta.sources[0]?.feed !== "hn" || parsed.meta.sources[0]?.index !== 1) throw new Error("source missing");
  if (!parsed.markdown.startsWith("Anthropic shipped")) throw new Error(parsed.markdown);
  if (spokenFromMarkdown(parsed.markdown) !== "Anthropic shipped a new model. OpenAI's last note is here.") {
    throw new Error(spokenFromMarkdown(parsed.markdown));
  }
});

test("a long article is cut on a sentence", () => {
  const sentence = "The launch window stayed open through the evening. ";
  const cut = capArticle(sentence.repeat(200));
  if (cut.length > 4_000) throw new Error(`too long: ${cut.length}`);
  if (!cut.endsWith(".")) throw new Error(cut.slice(-20));
});

test("a morning algorithm is due until it has run today", () => {
  const algorithm = { id: "brief", name: "Brief", prompt: "What changed." };
  const due = algorithmsDue([algorithm, { ...algorithm, id: "done", lastRunOn: "2026-11-04" }], "2026-11-04");
  if (due.length !== 1 || due[0]?.id !== "brief") throw new Error(due.map((item) => item.id).join(","));
});

test("publishing writes the markdown once, and a morning prompt stays one algorithm", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-playlists-"));
  const previous = process.env.HELLO_AGENT_DIR;
  process.env.HELLO_AGENT_DIR = root;
  try {
    const started = await startPlaylist({ prompt: "What changed in the models today.", hold: true });
    if (started.status !== "running") throw new Error(started.status);
    const published = await publishPlaylist(started.id, {
      title: "Models",
      markdown: "Two labs shipped notes.\n\nSee [the thread](https://news.ycombinator.com/item?id=1).",
      sources: [{ title: "Thread", url: "https://news.ycombinator.com/item?id=1" }],
    });
    if (published.markdown !== "Two labs shipped notes.\n\nSee [the thread](https://news.ycombinator.com/item?id=1).") {
      throw new Error(published.markdown);
    }
    if (published.sources[0]?.title !== "Thread") throw new Error("source dropped");
    const again = await publishPlaylist(started.id, { markdown: "A later draft that should not replace the saved one." });
    if (again.markdown.startsWith("A later draft")) throw new Error("second publish replaced the article");
    const disk = await readFile(path.join(root, "playlists", `${started.id}.md`), "utf8");
    if (!disk.includes('"title":"Models"')) throw new Error(disk.slice(0, 200));
    const first = await startPlaylist({ prompt: "My daily model brief.", everyMorning: true, hold: true });
    const second = await startPlaylist({ prompt: "My daily model brief.", everyMorning: true, hold: true });
    if (!first.algorithmId || first.id !== second.id) throw new Error(`${first.id} vs ${second.id}`);
    const saved = await saveAlgorithm("My daily model brief.", first.algorithmId);
    if (saved.prompt !== "My daily model brief.") throw new Error(saved.prompt);
    const morning = await keepMorning(started.id, "What changed in the models today.");
    const attached = await readPlaylist(started.id);
    if (attached?.algorithmId !== morning.id) throw new Error(attached?.algorithmId ?? "not attached");
    const due = (await listAlgorithms()).filter((item) => item.id === morning.id && item.lastRunOn !== todayKey());
    if (due.length > 0) throw new Error("a saved morning was still due today");
    await sweepInterrupted();
  } finally {
    if (previous === undefined) delete process.env.HELLO_AGENT_DIR;
    else process.env.HELLO_AGENT_DIR = previous;
    await rm(root, { recursive: true, force: true });
  }
});
