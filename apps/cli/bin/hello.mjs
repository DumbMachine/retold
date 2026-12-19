#!/usr/bin/env node
// npm / npx entry. Dependency-free on purpose, same role as t3code's launcher:
// prefer the installed native executable, otherwise run the packed Node bundle.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const packageJsonPath = path.join(import.meta.dirname, "../package.json");
const { version } = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

const SUPPORTED = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-arm64", "win32-x64"];

function helloHome() {
  const raw = (process.env.HELLO_HOME || "").trim();
  if (raw === "") return path.join(os.homedir(), ".hello");
  if (raw === "~") return os.homedir();
  if (raw.startsWith("~/")) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(raw);
}

function archiveName(key) {
  return `hello-${version}-${key}.tar.gz`;
}

function isComplete(dir) {
  try {
    return fs.readFileSync(path.join(dir, ".install-complete"), "utf8").trim() === version;
  } catch {
    return false;
  }
}

function releaseDir() {
  if (process.env.HELLO_RELEASE_DIR) return path.resolve(process.env.HELLO_RELEASE_DIR);
  const local = path.resolve(import.meta.dirname, "../../../release");
  return fs.existsSync(path.join(local, "SHA256SUMS")) ? local : undefined;
}

function expectedHash(sums, name) {
  const match = sums
    .split(/\r?\n/)
    .map((line) => /^([0-9a-f]{64})\s+\*?(\S+)$/i.exec(line.trim()))
    .find((found) => found && found[2] === name);
  return match ? match[1].toLowerCase() : undefined;
}

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`GET ${url} returned HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  fs.writeFileSync(file, bytes);
  return createHash("sha256").update(bytes).digest("hex");
}

function publish(staging, dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(staging, dir);
}

async function installFromRelease(dir, key) {
  const name = archiveName(key);
  const base = (process.env.HELLO_RELEASE_BASE_URL || "").replace(/\/+$/, "");
  const local = releaseDir();
  if (!base && !local) return false;
  if (!base && !fs.existsSync(path.join(local, name))) return false;

  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const staging = fs.mkdtempSync(`${dir}.staging-`);
  try {
    const file = path.join(staging, name);
    let sums;
    let hash;
    if (base) {
      sums = await (await fetch(`${base}/SHA256SUMS`)).text();
      hash = await download(`${base}/${name}`, file);
    } else {
      sums = fs.readFileSync(path.join(local, "SHA256SUMS"), "utf8");
      fs.copyFileSync(path.join(local, name), file);
      hash = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    }

    const expected = expectedHash(sums, name);
    if (!expected) throw new Error(`${name} is not listed in SHA256SUMS`);
    if (hash !== expected) throw new Error(`checksum mismatch for ${name}`);

    const extract = spawnSync("tar", ["-xzf", file, "-C", staging, "--strip-components=1"], {
      stdio: "inherit",
    });
    if (extract.status !== 0) throw new Error(`could not extract ${name}`);
    fs.rmSync(file);
    fs.chmodSync(path.join(staging, process.platform === "win32" ? "hello.exe" : "hello"), 0o755);
    fs.writeFileSync(path.join(staging, ".install-complete"), `${version}\n`);
    publish(staging, dir);
    return true;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function run(file, args, extraEnv = {}) {
  const child = spawn(file, args, {
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
  });
  child.on("error", (error) => fail(error));
  child.on("exit", (code, signal) => {
    if (signal) {
      process.exit(128 + (os.constants.signals[signal] || 1));
    }
    process.exit(code ?? 1);
  });
}

async function main() {
  const forward = process.argv.slice(2).filter((arg) => arg !== "--node");
  const forceNode = process.argv.includes("--node");
  if (!forceNode) {
    const key = `${process.platform}-${process.arch}`;
    if (!SUPPORTED.includes(key)) {
      throw new Error(`no hello build is available for ${key} (supported: ${SUPPORTED.join(", ")})`);
    }
    const dir = path.join(helloHome(), "runtime", "versions", version);
    const binary = path.join(dir, process.platform === "win32" ? "hello.exe" : "hello");
    if (!isComplete(dir)) {
      const installed = await installFromRelease(dir, key);
      if (!installed) {
        process.stderr.write(
          `hello: no native runtime for ${version}; running the Node bundle\n`,
        );
        run(process.execPath, [path.join(import.meta.dirname, "../dist/bin.mjs"), ...forward]);
        return;
      }
    }
    run(binary, forward, { HELLO_NPM_LAUNCHER: "1" });
    return;
  }

  run(process.execPath, [path.join(import.meta.dirname, "../dist/bin.mjs"), ...forward]);
}

function fail(error) {
  process.stderr.write(`hello: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}

await main().catch(fail);
