import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { InstallTally, failureSentence, hubCache, megabytes, modelBytes, modelCached, repoOf, setupSentence, sizeOfListing } from "./voice-setup.ts";

test("counts uv's downloads in bytes from its own lines", () => {
  const tally = new InstallTally();
  // Lines as uv printed them on a fresh install of the Mac app.
  assert.equal(tally.read("Downloading torch (132.1MiB)"), true);
  assert.equal(tally.read("Downloading en-core-web-sm (12.2MiB)"), true);
  assert.equal(tally.read("Downloading cpython-3.12.13-macos-aarch64-none (download) (17.4MiB)"), true);
  assert.equal(tally.read("Built docopt==0.6.2"), false);
  assert.equal(tally.read("import pkg_resources"), false);
  let seen = tally.progress();
  assert.equal(seen.done, 0);
  assert.equal(seen.total, Math.round(132.1 * 1024 ** 2) + Math.round(12.2 * 1024 ** 2) + Math.round(17.4 * 1024 ** 2));
  tally.read("Downloaded en-core-web-sm");
  seen = tally.progress();
  assert.equal(seen.done, Math.round(12.2 * 1024 ** 2));
  assert.equal(tally.installed, false);
  tally.read("Installed 110 packages in 1.01s");
  assert.equal(tally.installed, true);
});

test("says each stage in one sentence, in megabytes", () => {
  assert.equal(setupSentence("install", 0, null), "Setting up the voice. The first start takes a few minutes.");
  assert.equal(setupSentence("install", 0, 156e6), "Downloading what the voice needs (156 MB).");
  assert.equal(setupSentence("install", 212e6, 460e6), "Downloading what the voice needs: 212 MB of 460 MB.");
  assert.equal(setupSentence("model", 120e6, 330e6), "Downloading the voice: 120 MB of 330 MB.");
  assert.equal(setupSentence("model", 0, 330e6), "Downloading the voice (330 MB).");
  assert.equal(setupSentence("model", null, null), "Downloading the voice.");
  assert.equal(setupSentence("load", null, null), "Loading the voice.");
  assert.equal(megabytes(1.4e9), "1.4 GB");
  assert.equal(megabytes(800), "1 KB");
  assert.equal(megabytes(0), "0 MB");
});

test("a failure is one sentence a reader can act on", () => {
  assert.equal(failureSentence(["error: Failed to fetch: `https://pypi.org/simple/torch/`", "Caused by: dns error"]), "The voice could not download what it needs. Check the internet connection and try again.");
  assert.equal(failureSentence(["OSError: [Errno 28] No space left on device"]), "The voice could not be set up: this Mac is out of disk space.");
  assert.equal(failureSentence(["Traceback (most recent call last):", "KeyError: 'x'"]), "The voice did not start.");
  assert.equal(failureSentence([]), "The voice did not start.");
});

test("finds Hugging Face's cache by its own rules", () => {
  assert.equal(hubCache({ HF_HUB_CACHE: "/a" }), "/a");
  assert.equal(hubCache({ HF_HOME: "/h" }), path.join("/h", "hub"));
  assert.equal(hubCache({ XDG_CACHE_HOME: "/x" }), path.join("/x", "huggingface", "hub"));
  assert.equal(repoOf("mlx-community/Kokoro-82M-bf16"), "mlx-community/Kokoro-82M-bf16");
  assert.equal(repoOf("/Users/me/model"), null);
  assert.equal(repoOf("~/model"), null);
});

test("measures a model on disk, files still arriving included", async () => {
  const hub = await mkdtemp(path.join(tmpdir(), "hub-"));
  const env = { HF_HUB_CACHE: hub };
  const repo = "org/voice";
  assert.equal(await modelCached(repo, env), false);
  assert.equal(await modelBytes(repo, env), 0);
  const folder = path.join(hub, "models--org--voice");
  await mkdir(path.join(folder, "blobs"), { recursive: true });
  await writeFile(path.join(folder, "blobs", "aaa"), Buffer.alloc(1000));
  await writeFile(path.join(folder, "blobs", "bbb.incomplete"), Buffer.alloc(500));
  assert.equal(await modelBytes(repo, env), 1500);
  await mkdir(path.join(folder, "snapshots", "rev"), { recursive: true });
  await writeFile(path.join(folder, "snapshots", "rev", "config.json"), "{}");
  assert.equal(await modelCached(repo, env), false);
  await writeFile(path.join(folder, "snapshots", "rev", "kokoro.safetensors"), "");
  assert.equal(await modelCached(repo, env), true);
});

test("sizes a model from what MLX Audio downloads of its listing", () => {
  const listing = [
    { type: "file", path: "config.json", size: 100 },
    { type: "file", path: "kokoro-v1_0.safetensors", size: 133, lfs: { size: 327_000_000 } },
    { type: "file", path: "voices/af_heart.safetensors", size: 522_000 },
    { type: "file", path: "README.md", size: 9_000 },
    { type: "file", path: "samples/a.wav", size: 4_000_000 },
    { type: "directory", path: "voices", size: 0 },
  ];
  assert.equal(sizeOfListing(listing), 100 + 327_000_000 + 522_000);
  assert.equal(sizeOfListing({}), null);
  assert.equal(sizeOfListing([]), null);
});
