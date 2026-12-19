import assert from "node:assert/strict";
import { test } from "node:test";

import { parseScenes, plainScenes, scenePrompt } from "./scenes.ts";

const spoken = "Runlayer raised 90 million dollars. The Information says Microsoft's chief led it. Usage tripled in a year.";

test("scenes come up where their anchor is spoken, the first one at the start, and bad blocks are dropped", () => {
  const answer = JSON.stringify({
    scenes: [
      {
        anchor: "Usage tripled",
        title: "Why now",
        blocks: [
          { kind: "list", title: "Signals", items: ["Usage tripled", "IT wants control"] },
          { kind: "trend", title: "Usage", points: [{ label: "2025", value: 1, display: "1x" }, { label: "2026", value: 3, display: "3x" }] },
          { kind: "versus", title: "Half a versus", left: "A", right: "", rows: [] },
        ],
      },
      { anchor: "Microsoft's chief", title: "Only words", blocks: [{ kind: "note", title: "x", text: "y" }, { kind: "quote", text: "z", who: "w" }] },
      {
        anchor: "raised 90 million",
        title: "The round",
        blocks: [
          { kind: "stats", items: [{ value: "$90M", label: "Round" }, { value: 3, label: "Growth multiple" }, { label: "No value" }] },
          { kind: "table", title: "Who", columns: ["Investor", "Role"], rows: [["Microsoft's chief", "Lead"], ["Others", "Followed", "ignored"]] },
          { kind: "bars", title: "One row is not a comparison", rows: [{ label: "a", value: 1 }] },
          { kind: "map", places: ["nowhere"] },
        ],
      },
      { anchor: "not in the story", title: "Made up", blocks: [{ kind: "note", title: "x", text: "y" }] },
      { anchor: "The Information says", title: "Empty", blocks: [] },
    ],
  });
  const scenes = parseScenes(`Sure:\n${answer}`, spoken);
  assert.deepEqual(
    scenes?.map((scene) => [scene.title, scene.at, scene.blocks.map((block) => block.kind)]),
    [
      ["The round", 0, ["stats", "table"]],
      ["Why now", spoken.indexOf("Usage"), ["trend", "list"]],
    ],
  );
  const stats = scenes?.[0]?.blocks[0];
  assert.deepEqual(stats?.kind === "stats" ? stats.items.map((item) => item.value) : [], ["$90M", "3"]);
  const table = scenes?.[0]?.blocks[1];
  assert.deepEqual(table?.kind === "table" ? table.rows[1] : [], ["Others", "Followed"]);
  assert.equal(parseScenes("nothing", spoken), undefined);
});

test("with no model the screen shows the figures of each sentence", () => {
  const told = "Conduct raised $100 million at a 1.35 billion valuation. Nothing here. Growth was 42 percent.";
  const scenes = plainScenes(told);
  assert.deepEqual(
    scenes.map((scene) => [scene.at, scene.blocks[0]?.kind === "stats" ? scene.blocks[0].items.map((item) => item.value) : []]),
    [
      [0, ["$100 million", "1.35 billion"]],
      [told.indexOf("Growth"), ["42 percent"]],
    ],
  );
});

test("the prompt allows facts from the posts only when posts are given", () => {
  assert.match(scenePrompt(spoken, []), /Use only what the story says/);
  assert.match(scenePrompt(spoken, ["From X: a post"]), /facts from the source posts/);
});
