import assert from "node:assert/strict";
import { test } from "node:test";

import type { Story } from "./bands.ts";
import { coverPrompt, leadFigure, nameFromId, parseCover, plainCover, storyFigures, waitingOrError, type IssueSection } from "./issue.ts";

function story(id: string, title: string, scenes: Story["scenes"]): Story & { figure: string } {
  const made: Story = { id, title, spoken: "Spoken.", why: "", seconds: 30, sources: [], ...(scenes ? { scenes } : {}) };
  return { ...made, figure: leadFigure(made) };
}

const sections: IssueSection[] = [
  {
    id: "industry",
    name: "Industry",
    depth: "brief",
    status: "ready",
    titles: 0,
    posts: 0,
    stories: [
      story("a", "A flow with no figures", [{ at: 0, title: "How", blocks: [{ kind: "flow", title: "", steps: ["one", "two"] }] }]),
      story("b", "Runlayer Raises $90 Million", [
        {
          at: 0,
          title: "The round",
          blocks: [
            { kind: "bars", title: "Growth", rows: [{ label: "Corporate", value: 1, display: "1%" }, { label: "Consumer", value: 6, display: "6%" }] },
            { kind: "stats", items: [{ value: "$90M", label: "Round" }, { value: "a very long value indeed", label: "Too long" }, { value: "Higher", label: "No digit" }] },
          ],
        },
      ]),
    ],
  },
  {
    id: "vc",
    name: "VC",
    depth: "brief",
    status: "ready",
    titles: 0,
    posts: 0,
    stories: [story("c", "Sales miss target by 42%", undefined), story("d", "Cognition at $78 billion", [{ at: 0, title: "", blocks: [{ kind: "trend", title: "", points: [{ label: "then", value: 1, display: "10%" }, { label: "now", value: 2, display: "3%" }] }] }])],
  },
];

test("a story's figures are its large numbers first, then its charts, then its title", () => {
  const all = sections.flatMap((section) => section.stories);
  assert.deepEqual(storyFigures(all[1] as Story), ["$90M", "1%", "6%"]);
  assert.equal(leadFigure(all[0] as Story), "");
  assert.equal(leadFigure(all[2] as Story), "42%");
  assert.deepEqual(storyFigures(all[3] as Story), ["3%", "$78B"]);
});

test("with no model the cover leads with the first story that has a figure and shows each section", () => {
  const cover = plainCover(sections);
  assert.deepEqual(cover?.lead, { figure: "$90M", label: "Round", text: "Runlayer Raises $90 Million", band: "industry", story: "b" });
  assert.deepEqual(
    cover?.lines.map((line) => [line.story, line.band, line.figure, line.label]),
    [
      ["c", "vc", "42%", ""],
      ["d", "vc", "3%", "now"],
    ],
  );
  assert.equal(plainCover([]), null);
});

test("the model chooses the cover's stories, and each figure keeps the words its story gave it", () => {
  const prompt = coverPrompt(sections);
  assert.doesNotMatch(prompt, /Reader:|this reader/);
  assert.match(prompt, /1\. \[Industry\] Runlayer Raises \$90 Million — /);
  assert.match(prompt, /0\. \[Industry\] A flow with no figures \(no figure\)/);
  const cover = parseCover('Here: {"lead":3,"others":[1,3,0,9,2]}', sections);
  assert.equal(cover?.lead.story, "d");
  assert.equal(cover?.lead.figure, "3%");
  assert.equal(cover?.lead.text, "Cognition at $78 billion");
  assert.deepEqual(
    cover?.lines.map((line) => [line.story, line.figure, line.label]),
    [
      ["b", "$90M", "Round"],
      ["c", "42%", ""],
    ],
  );
  assert.equal(parseCover('{"lead":0,"others":[]}', sections), undefined);
  assert.equal(parseCover("no json", sections), undefined);
});

test("a section stopped by a model that was away says it is waiting, and anything else is an error", () => {
  const away = { status: "error" as const, error: "The model is at its rate limit.", away: true, stories: [] };
  assert.deepEqual(waitingOrError(away, true, "The model is at its rate limit. What needs it waits and tries again by itself."), { waiting: "The model is at its rate limit. What needs it waits and tries again by itself." });
  assert.match(waitingOrError(away, true, "").waiting ?? "", /tried again by itself/);
  assert.match(waitingOrError(away, false, "").waiting ?? "", /that day/);
  // Nothing tried yet today, with the model known to be away.
  assert.deepEqual(waitingOrError(undefined, true, "No model."), { waiting: "No model." });
  assert.deepEqual(waitingOrError(undefined, true, ""), {});
  assert.deepEqual(waitingOrError({ status: "error", error: "The run stopped. Run it again.", stories: [] }, true, "No model."), { error: "The run stopped. Run it again." });
});

test("a removed section saved before days kept their name is named from its id", () => {
  assert.equal(nameFromId("vc"), "VC");
  assert.equal(nameFromId("industry"), "Industry");
  assert.equal(nameFromId("deep-tech"), "Deep tech");
});
