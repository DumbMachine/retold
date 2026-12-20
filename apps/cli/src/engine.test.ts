import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";

import { engineStatus, engineSupported, ensureEngine, onPath, setRestAfter, stopEngine } from "./engine.ts";

// The real engine is Python and a model. Here uv is a small server, so what is tested is when it is started and stopped.
const folder = await mkdtemp(path.join(tmpdir(), "engine-"));
const bin = path.join(folder, "bin");
await mkdir(bin);
const before = { path: process.env.PATH, home: process.env.HELLO_AGENT_DIR };
process.env.HELLO_AGENT_DIR = folder;
// ps is in /bin, and ffmpeg is never there.
process.env.PATH = `${bin}:/usr/bin:/bin`;

const program = async (name: string, text: string) => {
  await writeFile(path.join(bin, name), text);
  await chmod(path.join(bin, name), 0o755);
};
await program(
  "uv",
  `#!${process.execPath}
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
require("node:http").createServer((request, response) => response.end("ok")).listen(port, "127.0.0.1");
`,
);

after(async () => {
  stopEngine();
  setRestAfter();
  process.env.PATH = before.path;
  if (before.home === undefined) delete process.env.HELLO_AGENT_DIR;
  else process.env.HELLO_AGENT_DIR = before.home;
  await rm(folder, { recursive: true, force: true });
});

const skip = engineSupported() ?? false;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check: () => boolean | Promise<boolean>): Promise<void> {
  for (let tries = 0; tries < 200; tries += 1) {
    if (await check()) return;
    await wait(25);
  }
  assert.fail("It did not happen in five seconds.");
}
const answers = (base: string) => fetch(base).then((response) => response.ok, () => false);

test("finds a program on a PATH only when it can be run", async () => {
  await writeFile(path.join(bin, "notes"), "text");
  await mkdir(path.join(bin, "folder"));
  assert.equal(onPath("uv", `/nowhere::${bin}`), true);
  assert.equal(onPath("notes", bin), false);
  assert.equal(onPath("folder", bin), false);
  assert.equal(onPath("uv", ""), false);
});

test("without ffmpeg the voice does not start, and says what to install", { skip }, async () => {
  await assert.rejects(ensureEngine(), /brew install ffmpeg/);
  const status = engineStatus();
  assert.equal(status.state, "failed");
  assert.equal(status.needs, "ffmpeg");
  assert.equal(status.retryable, true);
});

test("once ffmpeg is installed the next try starts it", { skip }, async () => {
  await program("ffmpeg", "#!/bin/sh\n");
  const base = await ensureEngine();
  assert.equal(await answers(base), true);
  assert.equal(engineStatus().state, "ready");
  assert.equal(engineStatus().needs, null);
});

test("rests when nobody uses it, stays up while somebody does, and wakes for the next piece", { skip }, async () => {
  setRestAfter(400);
  const base = await ensureEngine();
  for (let piece = 0; piece < 6; piece += 1) {
    await wait(150);
    assert.equal(await ensureEngine(), base);
  }
  // Looking at it is not using it.
  await until(() => engineStatus().state === "resting");
  await until(async () => !(await answers(base)));
  setRestAfter();
  const woken = ensureEngine();
  assert.equal(engineStatus().state, "starting");
  assert.equal(engineStatus().waking, true);
  assert.equal(await answers(await woken), true);
  assert.equal(engineStatus().waking, false);
});

test("an engine that was stopped does not turn into a resting one", { skip }, async () => {
  setRestAfter(100);
  await ensureEngine();
  stopEngine();
  await wait(250);
  assert.equal(engineStatus().state, "off");
});
