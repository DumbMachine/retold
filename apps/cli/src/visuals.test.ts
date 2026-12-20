import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { cleanScene, faultLine, faultsFrom, parsePlans, parseRepairs, placeScenes, forgetUnavailable, readVisuals, reportSet, reportsFrom, requestVisuals, sceneCount, sceneFaults, scenesPrompt, setRepairPrompt, visualsKey, visualsState, visualsStateOf, withoutScene, withoutSvgWords, VISUALS_VERSION, type Ask, type LayoutFault, type VisualScene } from "./visuals.ts";

const TEXT =
  "Most salespeople lose big deals by pitching too early. A researcher watched thousands of calls and found an order to the questions. First come situation questions, which gather facts. Second come problem questions, which uncover a difficulty. Third come implication questions, which make the problem larger in the buyer's mind. Fourth come need-payoff questions, where the buyer describes the benefit.";

const COST = { input: 100, output: 200, dollars: 0.01, model: "test/model" };

test("a plan is read from blocks, with values that run onto a second line", () => {
  const plans = parsePlans(
    [
      "Here is the plan.",
      "=== SCENE",
      'anchor: "Most salespeople lose big deals"',
      "title: Pitching early loses the deal",
      "form: before and after",
      "show: Two panels side by side.",
      "The left one shows a pitch at minute one.",
      "",
      "=== SCENE 2",
      "Anchor: Third come implication questions",
      "Title: Implication makes the problem bigger",
      "Form: growing circles",
      "Show: Three circles of growing size.",
    ].join("\n"),
  );
  assert.equal(plans.length, 2);
  assert.equal(plans[0]?.anchor, "Most salespeople lose big deals");
  assert.equal(plans[0]?.show, "Two panels side by side. The left one shows a pitch at minute one.");
  assert.equal(plans[1]?.title, "Implication makes the problem bigger");
  assert.equal(plans[1]?.html, undefined);
});

test("a block may carry its drawing after an html line, and the drawing may contain anything", () => {
  const plans = parsePlans(
    ["=== SCENE", "anchor: First come situation questions", "title: Facts first", "--- html", "<style>.s-a{color:var(--ink)}</style>", '<p class="s-a">title: not a field {"json": "is fine"}</p>', "<svg viewBox=\"0 0 360 100\"></svg>", "=== SCENE", "anchor: Second come", "title: Then the problem", "--- html", "<div>two</div>"].join(
      "\n",
    ),
  );
  assert.equal(plans.length, 2);
  assert.equal(plans[0]?.title, "Facts first");
  assert.match(plans[0]?.html ?? "", /title: not a field \{"json": "is fine"\}/);
  assert.equal(plans[1]?.html, "<div>two</div>");
});

test("an answer with no blocks gives no plans", () => {
  assert.deepEqual(parsePlans("I could not do that."), []);
});

test("scenes are placed at their anchors, and the first opens the text", () => {
  const places = placeScenes(["A researcher watched thousands", "Second come problem questions", "fourth come need-payoff questions,"], TEXT);
  assert.equal(places[0], 0);
  assert.equal(places[1], TEXT.indexOf("Second come problem"));
  assert.equal(places[2], TEXT.indexOf("Fourth come need-payoff"));
});

test("a scene whose anchor is not in the text is put between its neighbours", () => {
  const third = TEXT.indexOf("Third come implication");
  const places = placeScenes(["Most salespeople", "words that are nowhere in it", "Third come implication questions"], TEXT);
  assert.equal(places[0], 0);
  assert.equal(places[2], third);
  assert.ok((places[1] ?? 0) > 0 && (places[1] ?? 0) < third);
  const tail = placeScenes(["Most salespeople", "nowhere at all", "also nowhere"], TEXT);
  assert.ok((tail[1] ?? 0) > 0 && (tail[2] ?? 0) > (tail[1] ?? 0) && (tail[2] ?? 0) < TEXT.length);
});

test("an anchor that is misquoted at its end is found by its opening words", () => {
  const places = placeScenes(["Most salespeople", "Third come implication questions that grow"], TEXT);
  assert.equal(places[1], TEXT.indexOf("Third come implication"));
});

test("anything that loads from the network or leaves the frame is removed", () => {
  const html = cleanScene(
    [
      "```html",
      '<link rel="stylesheet" href="https://example.com/a.css">',
      "<style>@import url(https://example.com/b.css); .s-x{background:url('https://example.com/c.png')}</style>",
      '<script src="https://example.com/d.js"></script>',
      "<script>window.onprogress = (p) => {};</script>",
      '<img src="https://example.com/e.png" alt="e"><img src="data:image/png;base64,AAAA" alt="ok">',
      '<a href="https://example.com">out</a><a href="javascript:alert(1)">js</a>',
      '<iframe src="https://example.com"></iframe><form action="/x"><input></form><object data="x"></object><embed src="x">',
      '<meta http-equiv="refresh" content="0;url=https://example.com"><base href="https://example.com/">',
      '<svg viewBox="0 0 360 100"><use href="#local"/><image href="//example.com/f.png"/></svg>',
      "```",
    ].join("\n"),
  );
  assert.ok(html);
  assert.doesNotMatch(html, /example\.com/);
  assert.doesNotMatch(html, /<(?:link|iframe|form|object|embed|meta|base)\b/i);
  assert.doesNotMatch(html, /javascript:/);
  assert.doesNotMatch(html, /@import/);
  assert.doesNotMatch(html, /```/);
  assert.match(html, /window\.onprogress/);
  assert.match(html, /data:image\/png/);
  assert.match(html, /href="#local"/);
});

test("a whole document is cut down to its styles and its body", () => {
  const html = cleanScene("<!doctype html><html><head><title>x</title><style>.s-a{color:var(--ink)}</style></head><body><h1 class=\"s-a\">Point</h1></body></html>");
  assert.equal(html?.includes("<body"), false);
  assert.match(html ?? "", /\.s-a\{color:var\(--ink\)\}/);
  assert.match(html ?? "", /<h1 class="s-a">Point<\/h1>/);
});

test("a scene that is too large, or is not markup, is refused", () => {
  assert.equal(cleanScene(`<div>${"x".repeat(30_000)}</div>`), undefined);
  assert.equal(cleanScene("Sorry, I cannot draw that."), undefined);
  assert.equal(cleanScene(""), undefined);
});

test("the key depends on the text and not on its spacing", () => {
  assert.equal(visualsKey("a  b\n c"), visualsKey("a b c"));
  assert.notEqual(visualsKey("a b c"), visualsKey("a b d"));
  assert.match(visualsKey("a"), /^[a-f0-9]{64}$/);
});

function fakeAsk(calls: string[], drawings: (index: number) => string): Ask {
  let drawn = 0;
  return async ({ prompt }) => {
    if (prompt.includes("You are the art director")) {
      calls.push("plan");
      return {
        text: ["=== SCENE", "anchor: Most salespeople lose big deals", "title: Pitching early loses", "form: before and after", "show: Two panels.", "=== SCENE", "anchor: Third come implication questions", "title: Implication grows the problem", "form: circles", "show: Three circles."].join("\n"),
        cost: COST,
      };
    }
    calls.push("draw");
    const index = drawn;
    drawn += 1;
    return { text: drawings(index), cost: COST };
  };
}

test("when the model does not answer the state is unavailable, with a reason and a time to ask again", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visuals-"));
  try {
    const ask: Ask = async () => {
      throw new Error("429 rate_limit_error: this request would exceed your account's rate limit");
    };
    let asked = 0;
    const counting: Ask = (input) => {
      asked += 1;
      return ask(input);
    };
    const made = await requestVisuals({ text: TEXT, wait: true }, root, counting);
    assert.equal(made.state, "unavailable");
    assert.match(made.reason ?? "", /rate limit[\s\S]*tried again by itself/);
    assert.ok((made.retryAt ?? 0) > Date.now());
    assert.equal(asked, 2);
    // Until then nothing is asked again, for this text or any other, and nobody is told "making".
    const again = await requestVisuals({ text: TEXT }, root, counting);
    const other = await requestVisuals({ text: `${TEXT} And one more sentence.` }, root, counting);
    assert.equal(again.state, "unavailable");
    assert.equal(other.state, "unavailable");
    assert.equal(asked, 2);
    assert.equal((await visualsState(visualsKey(TEXT), root)).state, "unavailable");
    forgetUnavailable();
    const signedOut: Ask = async () => ({ text: "", cost: { input: 0, output: 0, dollars: 0, model: "none" } });
    const none = await requestVisuals({ text: TEXT, wait: true }, root, signedOut);
    assert.equal(none.state, "unavailable");
    assert.match(none.reason ?? "", /No model is signed in/);
    forgetUnavailable();
    await assert.rejects(() => requestVisuals({ text: "too short" }, root, ask), /not enough text/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a scene answered twice keeps the second drawing", () => {
  const one = '<style>.s-a{}</style><p class="eyebrow">Bombay</p><h1>The meeting erupted</h1><svg viewBox="0 0 360 10"><text>first</text></svg><p>Caption.</p>';
  const two = '<style>.s-b{}</style><p class="eyebrow">Bombay</p><h1>The meeting erupted</h1><svg viewBox="0 0 360 10"><text>second</text></svg><p>Caption two.</p>';
  const html = cleanScene(`${one}\nlú\n${two}`);
  assert.equal(html, two);
  const twoHeads = '<h1>One point</h1><svg viewBox="0 0 1 1"></svg><h1>Another point</h1><p>x</p>';
  assert.equal(cleanScene(twoHeads), twoHeads);
});

test("the check finds labels that cannot fit, small type and fixed colours", async () => {
  const { lintScene } = await import("./visuals.ts");
  const good =
    '<h1>Point</h1><svg viewBox="0 0 360 200" width="100%"><g font-size="14" text-anchor="middle"><text x="180" y="40">Buy Rials</text><text x="180" y="80"><tspan x="180">Melt to</tspan><tspan x="180" dy="16">silver ingots</tspan></text></g><circle cx="20" cy="20" r="8" fill="var(--accent)"/></svg>';
  assert.deepEqual(lintScene(good), []);
  const long = '<svg viewBox="0 0 360 200"><text x="180" y="40" text-anchor="middle" font-size="14">In America, the political system still outweighs a giant corporation.</text></svg>';
  assert.match(lintScene(long).join("\n"), /does not wrap/);
  const off = '<svg viewBox="0 0 360 200"><g text-anchor="start"><text x="300" y="40" style="font-size:14px">bullion dealer</text></g></svg>';
  assert.match(lintScene(off).join("\n"), /runs off the right edge/);
  const inherited = '<svg viewBox="0 0 360 200" font-size="14"><g text-anchor="end"><text x="60" y="40">bullion dealer in London</text></g><text x="20" y="80">ok</text></svg>';
  assert.match(lintScene(inherited).join("\n"), /runs off the left edge/);
  assert.equal(lintScene(inherited).length, 1);
  const small = '<svg viewBox="0 0 720 200"><text x="20" y="40" font-size="14">tiny</text></svg>';
  assert.match(lintScene(small).join("\n"), /too small to read|shrinks/);
  const colours = '<div style="color:#333">x</div><svg viewBox="0 0 360 10"><rect fill="white"/></svg>';
  assert.match(lintScene(colours).join("\n"), /will not follow light and dark/);
  assert.match(lintScene("<svg><text>x</text></svg>").join("\n"), /no viewBox/);
});

test("the check finds labels that spill out of their box or sit on each other", async () => {
  const { lintScene } = await import("./visuals.ts");
  const spill = '<svg viewBox="0 0 360 120"><rect x="40" y="20" width="120" height="40" fill="var(--tint)"/><text x="100" y="45" text-anchor="middle" font-size="14">Rs 632 million reserves</text></svg>';
  assert.match(lintScene(spill).join("\n"), /spills over the edge/);
  const fits = '<svg viewBox="0 0 360 120"><g transform="translate(20 10)"><rect x="40" y="20" width="120" height="40" fill="var(--tint)"/><text x="100" y="45" text-anchor="middle" font-size="14">Reserves</text></g><text x="300" y="45" text-anchor="middle" font-size="14">Equity</text></svg>';
  assert.deepEqual(lintScene(fits), []);
  const ring = '<svg viewBox="0 0 360 120"><circle cx="180" cy="60" r="30" fill="var(--tint-3)"/><text x="180" y="64" text-anchor="middle" font-size="14">dozens of other apps</text></svg>';
  assert.match(lintScene(ring).join("\n"), /circle it sits in/);
  const clash = '<svg viewBox="0 0 360 120"><text x="100" y="50" font-size="14">Rs 735m debt</text><text x="120" y="56" font-size="14">annual interest</text><use href="#bead"/><path marker-end="url(#face)"/></svg>';
  const found = lintScene(clash).join("\n");
  assert.match(found, /overlap each other/);
  assert.doesNotMatch(found, /will not follow/);
  const turned = '<svg viewBox="0 0 360 120"><g transform="rotate(-90 20 60)"><text x="20" y="60" font-size="13">Price</text><text x="20" y="60" font-size="13">Other</text></g></svg>';
  assert.deepEqual(lintScene(turned), []);
});

test("what a model left behind its answer is cut off", () => {
  assert.equal(cleanScene('<h1>Point</h1><p class="s-a">The author decided.</p>\n-vesm <|fim_suffix|>\n\nmobileswi'), '<h1>Point</h1><p class="s-a">The author decided.</p>');
  assert.equal(cleanScene('<h1>Point</h1><svg viewBox="0 0 1 1"><path d="M0 0"/></svg> trailing'), '<h1>Point</h1><svg viewBox="0 0 1 1"><path d="M0 0"/></svg>');
});

test("a second draft under a reworded headline is still the one kept", () => {
  const one = "<style>.s-a{}</style><h1>Almost nothing solid existed</h1><div><p>first</p></div>";
  const two = "<style>.s-b{}</style><h1>The record left a gap</h1><div><p>second</p></div>";
  assert.equal(cleanScene(`${one}\n${two}`), two);
});

test("a report from the page is kept only where it is well formed", () => {
  const faults = faultsFrom([{ kind: "overlap", text: "  a  label ", other: "b", px: 3.6, blocking: true }, { kind: "nonsense" }, "x", { kind: "small", px: 9 }, ...Array.from({ length: 20 }, () => ({ kind: "wide", blocking: true }))]);
  assert.equal(faults.length, 12);
  assert.deepEqual(faults[0], { kind: "overlap", text: "a label", other: "b", px: 4, blocking: true });
  assert.deepEqual(faults[1], { kind: "small", px: 9, blocking: false });
  assert.deepEqual(faultsFrom("no"), []);
});

test("longer texts get more scenes, six at most", () => {
  assert.deepEqual(sceneCount("x".repeat(500)), { least: 2, most: 3 });
  assert.deepEqual(sceneCount("x".repeat(1500)), { least: 3, most: 4 });
  assert.deepEqual(sceneCount("x".repeat(3000)), { least: 4, most: 6 });
  assert.deepEqual(sceneCount("x".repeat(9000)), { least: 6, most: 8 });
});

test("one prompt asks for every scene, and carries the text, the source material, the kit and the rule on words", () => {
  const prompt = scenesPrompt(TEXT, "SPIN", ["The study covered 35,000 calls."]);
  assert.match(prompt, /=== SCENE/);
  assert.match(prompt, /--- html/);
  assert.match(prompt, /35,000 calls/);
  assert.match(prompt, /Title: SPIN/);
  assert.match(prompt, /words never go inside a drawing/);
  for (const piece of ["v-steps", "v-flow", "v-cycle", "v-hub", "v-compare", "v-timeline", "v-bars", "v-stat", "v-cast", "v-quote", "v-formula", "v-legend"]) assert.ok(prompt.includes(piece), piece);
  assert.match(prompt, /--accent-5/);
  assert.match(prompt, /method with steps[\s\S]*v-steps[\s\S]*v-formula/);
  assert.match(scenesPrompt(TEXT, undefined, []), /Use only what the text says/);
});

const GOOD_ONE = '<h1>Pitching early loses</h1><div class="v-compare"><section><h3>Early</h3><p>Pitch first.</p></section><section><h3>Later</h3><p>Ask first.</p></section></div>';
const GOOD_TWO = '<h1>Implication grows the problem</h1><svg viewBox="0 0 340 120"><circle cx="60" cy="60" r="20" fill="var(--accent)"/><text x="60" y="60">1</text></svg><div class="v-legend"><span><b>1</b>The problem</span></div>';
const WORDY = '<h1>Implication grows the problem</h1><svg viewBox="0 0 340 120"><circle cx="60" cy="60" r="20" fill="var(--accent)"/><text x="60" y="60">the problem grows</text></svg>';

function answerOf(scenes: readonly string[]): string {
  const anchors = ["Most salespeople lose big deals", "Third come implication questions", "Fourth come need-payoff questions"];
  const titles = ["Pitching early loses", "Implication grows the problem", "The buyer names the benefit"];
  return scenes.flatMap((html, index) => ["=== SCENE", `anchor: ${anchors[index]}`, `title: ${titles[index]}`, "--- html", html]).join("\n");
}

test("every scene comes from one call, is saved under the text's key, and is not made twice", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visuals-"));
  try {
    let calls = 0;
    const ask: Ask = async () => {
      calls += 1;
      return { text: answerOf([GOOD_ONE, GOOD_TWO]), cost: COST };
    };
    const first = await requestVisuals({ text: TEXT }, root, ask);
    const second = await requestVisuals({ text: TEXT }, root, ask);
    assert.equal(first.state, "making");
    assert.equal(second.state, "making");
    const made = await requestVisuals({ text: TEXT, wait: true }, root, ask);
    assert.equal(made.state, "ready");
    assert.equal(made.scenes.length, 2);
    assert.equal(made.scenes[0]?.at, 0);
    assert.equal(made.scenes[1]?.at, TEXT.indexOf("Third come implication"));
    assert.equal(made.key, visualsKey(TEXT));
    assert.equal(calls, 1);
    const saved = await readVisuals(made.key, root);
    assert.equal(saved?.version, VISUALS_VERSION);
    assert.equal(saved?.repaired, undefined);
    assert.equal(saved?.cost?.output, 200);
    assert.deepEqual(await readdir(path.join(root, "visuals")), [`${made.key}.json`]);
    const again = await requestVisuals({ text: `  ${TEXT}\n` }, root, ask);
    assert.equal(again.state, "ready");
    assert.equal(calls, 1);
    assert.equal((await visualsState(made.key, root)).state, "ready");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("words inside a drawing are a fault, and a numeral on a marker is not", () => {
  assert.deepEqual(sceneFaults(GOOD_TWO).blocking, []);
  const faults = sceneFaults(WORDY);
  assert.equal(faults.blocking.length, 1);
  assert.match(faults.blocking[0] ?? "", /the problem grows. inside the SVG[\s\S]*v-legend/);
  assert.equal(sceneFaults('<h1>x</h1><svg><rect width="10" height="10" fill="var(--ink)"/></svg>').blocking.length, 1);
  const bare = withoutSvgWords(`${WORDY}<svg viewBox="0 0 10 10"><text>2</text></svg>`);
  assert.ok(!bare.includes("the problem grows"));
  assert.ok(bare.includes("<text>2</text>"));
});

test("a set with words in a drawing gets one repair call for all its faulty scenes", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visuals-"));
  try {
    const prompts: string[] = [];
    const ask: Ask = async ({ prompt }) => {
      prompts.push(prompt);
      if (prompts.length === 1) return { text: answerOf([GOOD_ONE, WORDY, WORDY.replace("the problem grows", "the buyer speaks")]), cost: COST };
      // The second scene comes back right; the third comes back still wrong.
      return { text: ["=== SCENE 2", "--- html", GOOD_TWO, "=== SCENE 3", "--- html", WORDY].join("\n"), cost: COST };
    };
    const made = await requestVisuals({ text: TEXT, wait: true }, root, ask);
    assert.equal(prompts.length, 2);
    assert.match(prompts[1] ?? "", /=== SCENE 2[\s\S]*the problem grows[\s\S]*=== SCENE 3[\s\S]*the buyer speaks/);
    assert.ok(!(prompts[1] ?? "").includes("=== SCENE 1\n"));
    // The scene still broken after the repair is left out, since two good ones remain.
    assert.equal(made.scenes.length, 2);
    assert.equal(made.scenes[1]?.html, GOOD_TWO);
    assert.equal(made.scenes[1]?.repaired, true);
    assert.equal((await readVisuals(made.key, root))?.repaired, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a repair answer is read by scene number", () => {
  const read = parseRepairs(["=== SCENE 2", "--- html", "<p>two</p>", "=== SCENE 4", "title: x", "--- html", "<p>four</p>"].join("\n"));
  assert.deepEqual([...read.keys()], [2, 4]);
  assert.equal(read.get(4), "<p>four</p>");
  const prompt = setRepairPrompt([{ index: 1, title: "T", html: "<p>x</p>", faults: ["It is wide."] }]);
  assert.match(prompt, /=== SCENE 2\ntitle: T\nfaults:\n- It is wide\.\n--- html\n<p>x<\/p>/);
});

test("an answer that cannot be read is asked for once more, then the text is none and the next is still asked", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visuals-"));
  try {
    let calls = 0;
    const ask: Ask = async () => {
      calls += 1;
      return { text: "I cannot.", cost: COST };
    };
    const made = await requestVisuals({ text: TEXT, wait: true }, root, ask);
    assert.equal(made.state, "none");
    assert.equal(calls, 2);
    const other = await requestVisuals({ text: `${TEXT} And one more sentence.`, wait: true }, root, ask);
    assert.equal(other.state, "none");
    assert.equal(calls, 4);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("each fault becomes a sentence that names the words and says what to do", () => {
  assert.match(faultLine({ kind: "overlap", text: "Suspected vulnerabilities", other: "146", blocking: true }), /"Suspected vulnerabilities" overlaps "146"/);
  assert.match(faultLine({ kind: "wide", blocking: true }), /wider than the screen/);
  assert.match(faultLine({ kind: "spill", text: "Economic Review", px: 14, blocking: true }), /spills out[\s\S]*14px/);
});

test("the page's report for a set: clean scenes are checked, faulty ones are drawn again together once, and one still broken is dropped", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visuals-"));
  try {
    let calls = 0;
    const ask: Ask = async ({ prompt }) => {
      calls += 1;
      if (calls === 1) return { text: answerOf([GOOD_ONE, GOOD_TWO, GOOD_TWO.replace("Implication grows the problem", "The buyer names the benefit")]), cost: COST };
      assert.match(prompt, /"Early" overlaps "Later"/);
      assert.match(prompt, /wider than the screen/);
      return { text: ["=== SCENE 1", "--- html", GOOD_ONE.replace("Pitch first.", "Pitch."), "=== SCENE 2", "--- html", GOOD_TWO].join("\n"), cost: COST };
    };
    const made = await requestVisuals({ text: TEXT, wait: true }, root, ask);
    const [one, two, three] = made.scenes;
    assert.ok(one && two && three);
    const overlap: LayoutFault = { kind: "overlap", text: "Early", other: "Later", blocking: true };
    const wide: LayoutFault = { kind: "wide", blocking: true };
    const after = await reportSet(made.key, [{ id: one.id, rev: 0, faults: [overlap] }, { id: two.id, rev: 0, faults: [wide] }, { id: three.id, rev: 0, faults: [] }], root, ask);
    assert.equal(calls, 2);
    assert.equal(after.scenes.length, 3);
    assert.equal(after.scenes[0]?.rev, 1);
    assert.equal(after.scenes[0]?.repaired, true);
    assert.equal(after.scenes[0]?.checked, undefined);
    assert.equal(after.scenes[2]?.checked, true);
    assert.equal((await readVisuals(made.key, root))?.repaired, true);
    // A report for the drawing that was replaced changes nothing.
    const stale = await reportSet(made.key, [{ id: one.id, rev: 0, faults: [overlap] }], root, ask);
    assert.equal(stale.scenes.length, 3);
    // The repaired scene is measured once more: clean passes, still broken is dropped, and no call is made.
    const last = await reportSet(made.key, [{ id: one.id, rev: 1, faults: [] }, { id: two.id, rev: 1, faults: [wide] }], root, ask);
    assert.equal(calls, 2);
    assert.equal(last.scenes.length, 2);
    assert.equal(last.scenes[0]?.checked, true);
    // The set has had its repair: a scene found broken later is dropped without a call.
    const gone = await reportSet(made.key, [{ id: three.id, rev: 0, faults: [wide] }], root, ask);
    assert.equal(calls, 2);
    assert.equal(gone.scenes.length, 1);
    assert.equal(gone.scenes[0]?.at, 0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reports from the page are kept only where well formed", () => {
  const reports = reportsFrom([{ scene: "abc", rev: 0, faults: [{ kind: "wide", blocking: true }, { kind: "nonsense" }] }, { scene: 3 }, "x"]);
  assert.equal(reports.length, 1);
  assert.equal(reports[0]?.faults.length, 1);
});
