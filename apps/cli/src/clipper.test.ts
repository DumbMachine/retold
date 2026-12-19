import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { clipInput, clipperToken, mayGreet, tokenMatches } from "./clipper.ts";

test("the token is given to an extension on this machine, and never to a web page", () => {
  assert.equal(mayGreet({ host: "127.0.0.1:4173", origin: "chrome-extension://abcdef" }), true);
  assert.equal(mayGreet({ host: "localhost:4173", origin: "moz-extension://1234-5678" }), true);
  assert.equal(mayGreet({ host: "127.0.0.1:4173" }), true);
  assert.equal(mayGreet({ host: "127.0.0.1:4173", origin: "https://example.com" }), false);
  assert.equal(mayGreet({ host: "127.0.0.1:4173", origin: "null" }), false);
  // A page that points its own name at this machine is still a page.
  assert.equal(mayGreet({ host: "evil.example:4173", origin: "chrome-extension://abcdef" }), false);
  assert.equal(mayGreet({ origin: "chrome-extension://abcdef" }), false);
});

test("a clip carries the token the app made, and nothing else will do", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "hello-clipper-"));
  try {
    const token = await clipperToken(root);
    assert.ok(token.length >= 32);
    assert.equal(await clipperToken(root), token);
    assert.equal(await tokenMatches(token, root), true);
    assert.equal(await tokenMatches(`${token}x`, root), false);
    assert.equal(await tokenMatches(undefined, root), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a clip is a page, a link, a selection or a follow, of a web address", () => {
  assert.deepEqual(clipInput({ action: "page", url: "https://a.example/p", title: "P", html: "<p>x</p>" }), { action: "page", url: "https://a.example/p", title: "P", html: "<p>x</p>" });
  assert.throws(() => clipInput({ action: "page", url: "file:///etc/passwd" }), /web page/);
  assert.throws(() => clipInput({ action: "delete", url: "https://a.example" }), /Unknown action/);
});
