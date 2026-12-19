import assert from "node:assert/strict";
import { test } from "node:test";

import { arrange, askable, processingList } from "./model-order.ts";

const a = { provider: "anthropic", modelId: "claude-sonnet-5-5" };
const b = { provider: "openai-codex", modelId: "gpt-6-sol" };
const c = { provider: "openai", modelId: "gpt-6-sol" };

test("the saved order comes first, and a model it does not name keeps its place after", () => {
  assert.deepEqual(arrange([a, b, c], { order: ["openai/gpt-6-sol"], off: [] }), [c, a, b]);
});

test("a model turned off is not asked", () => {
  assert.deepEqual(askable([a, b, c], { order: [], off: ["anthropic/claude-sonnet-5-5"] }), [b, c]);
});

test("with every model off the first is still asked", () => {
  assert.deepEqual(askable([a, b], { order: [], off: ["anthropic/claude-sonnet-5-5", "openai-codex/gpt-6-sol"] }), [a]);
});

test("a pinned model goes first and stays on", () => {
  assert.deepEqual(askable([a, b, c], { order: [], off: ["openai/gpt-6-sol"] }, c), [c, a, b]);
});

test("a list the reader chose is exactly that list, and the app's own models do not join it", () => {
  assert.deepEqual(processingList([a, b, c], { order: ["openai/gpt-6-sol"], off: [], chosen: true }), [c]);
});

test("before the reader chooses, the app's own models follow the ones named", () => {
  assert.deepEqual(processingList([a, b], { order: ["openai-codex/gpt-6-sol"], off: [] }), [b, a]);
});
