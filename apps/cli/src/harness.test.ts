import assert from "node:assert/strict";
import { test } from "node:test";

import type { Message } from "@earendil-works/pi-ai";

import { cursorModels, isHarness, plainFailure, render } from "./harness.ts";
import { modelFailure } from "./agent.ts";

test("a transcript of one question becomes the instructions and that question", () => {
  const messages = [
    { role: "system", content: "Answer with one word." },
    { role: "user", content: "Say OK.", timestamp: 0 },
  ] as Message[];
  assert.deepEqual(render(messages), { system: "Answer with one word.", prompt: "Say OK." });
});

test("a longer transcript keeps its turns in order, named", () => {
  const messages = [
    { role: "user", content: "One", timestamp: 0 },
    { role: "assistant", content: [{ type: "text", text: "Two" }] },
    { role: "user", content: [{ type: "text", text: "Three" }], timestamp: 0 },
  ] as Message[];
  assert.equal(render(messages).prompt, "User:\nOne\n\nAssistant:\nTwo\n\nUser:\nThree");
});

test("a harness failure is worded so the fallback knows a limit and a refused model", () => {
  assert.equal(modelFailure(plainFailure("You’ve hit your usage limit. Upgrade to Plus, or try again at Dec 30th.")), "limited");
  assert.equal(modelFailure(plainFailure('[claude-code:unrecognized_model] {"model":"x"}')), "refused");
  assert.equal(modelFailure(plainFailure("Error: Authentication required. Please run 'agent login' first")), "signin");
  assert.equal(modelFailure("The 'gpt-6-sol' model is not supported when using Codex with a ChatGPT account."), "refused");
});

test("cursor's model list is read one model a line, headings left out", () => {
  const listed = "Available models:\n\nauto - Auto (current)\nsonnet-5.5 - Claude Sonnet 5.5\n  gpt-6-sol (GPT-6 Sol)\ncomposer-2\n\nTip: use --model <id>\n";
  assert.deepEqual(cursorModels(listed), [
    { id: "auto", name: "Auto" },
    { id: "sonnet-5.5", name: "Claude Sonnet 5.5" },
    { id: "gpt-6-sol", name: "GPT-6 Sol" },
    { id: "composer-2", name: "composer-2" },
  ]);
  assert.deepEqual(cursorModels("Error: Authentication required. Run 'agent login'."), []);
});

test("only the three programs are harnesses", () => {
  assert.ok(isHarness("claude-code") && isHarness("codex-cli") && isHarness("cursor"));
  assert.ok(!isHarness("anthropic") && !isHarness("openai-codex"));
});
