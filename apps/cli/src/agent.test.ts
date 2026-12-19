import assert from "node:assert/strict";
import { test } from "node:test";

import { askOrder, forgetModels, modelFailure, modelStatus, modelTrouble, noteModelDown, noteModelOk } from "./agent.ts";

const claude = { provider: "anthropic", modelId: "claude-sonnet-5-5" };
const sol = { provider: "openai-codex", modelId: "gpt-6-sol" };
const luna = { provider: "openai-codex", modelId: "gpt-6-luna" };

test("a failure is told apart: refused for good, at its limit, a bad sign-in, or just silent", () => {
  assert.equal(modelFailure("The agent did not answer (model_error) 429 rate_limit_error: This request would exceed your account's rate limit"), "limited");
  assert.equal(modelFailure("'gpt-6-sol' is not supported when using Codex with a ChatGPT account"), "refused");
  assert.equal(modelFailure("401 authentication_error"), "signin");
  assert.equal(modelFailure("The model took too long to answer"), "other");
  assert.equal(modelTrouble("529 overloaded"), "The model is at its rate limit.");
  assert.equal(modelTrouble("socket hang up"), "The model did not answer.");
});

test("the preferred model is asked first, a refused one never again, and one at its limit is left alone for a while", () => {
  forgetModels();
  const now = 1_000_000;
  assert.deepEqual(askOrder([claude, sol, luna], now), [claude, sol, luna]);
  noteModelDown("429 rate_limit_error", "anthropic/claude-sonnet-5-5");
  noteModelDown("'gpt-6-sol' is not supported when using Codex with a ChatGPT account", "openai-codex/gpt-6-sol");
  assert.deepEqual(askOrder([claude, sol, luna]), [luna]);
  // After the wait the preferred one is first again. The refused one stays out.
  assert.deepEqual(askOrder([claude, sol, luna], Date.now() + 6 * 60_000), [claude, luna]);
  // With every model down, each is still asked: the caller is the one who waits.
  noteModelDown("timeout", "openai-codex/gpt-6-luna");
  assert.deepEqual(askOrder([claude, sol, luna]), [claude, luna]);
  forgetModels();
});

test("the status says which model is answering", () => {
  forgetModels();
  assert.equal(modelStatus().state, "unknown");
  noteModelOk("openai-codex/gpt-6-luna");
  const status = modelStatus();
  assert.equal(status.state, "ok");
  assert.equal(status.using, "openai-codex/gpt-6-luna");
  assert.equal(status.reason, "");
  forgetModels();
});
