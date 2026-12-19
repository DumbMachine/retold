// Puts what the Mac app carries where Tauri looks for it:
//   src-tauri/binaries/hello-<triple>   the program (pnpm build:exe), run by the app in the background
//   src-tauri/resources/client          the web UI the program serves
//   src-tauri/resources/bin/uv          uv, which the voice and the file readers need, so nobody has to install it
//   src-tauri/resources/voice           apps/voice with its lock, so every Mac builds the voice from the versions tested
// --stub writes a placeholder program for `tauri dev`, which points the window at a program already running.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync, copyFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const tauri = path.resolve(here, "../src-tauri");
const root = path.resolve(here, "../../..");
const stub = process.argv.includes("--stub");
const triple = execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();

const binaries = path.join(tauri, "binaries");
const resources = path.join(tauri, "resources");
mkdirSync(binaries, { recursive: true });
mkdirSync(path.join(resources, "bin"), { recursive: true });
const program = path.join(binaries, `hello-${triple}`);

if (stub) {
  if (!existsSync(program)) {
    writeFileSync(program, "#!/bin/sh\necho 'tauri dev runs no program of its own; start pnpm dev' >&2\nexit 1\n");
    chmodSync(program, 0o755);
  }
  mkdirSync(path.join(resources, "client"), { recursive: true });
  mkdirSync(path.join(resources, "voice"), { recursive: true });
  console.log("[desktop] placeholder program for tauri dev");
  process.exit(0);
}

run("pnpm", ["build:exe"], root);
copyFileSync(path.join(root, "apps/cli/dist-exe/hello"), program);
chmodSync(program, 0o755);

rmSync(path.join(resources, "client"), { recursive: true, force: true });
cpSync(path.join(root, "apps/web/dist"), path.join(resources, "client"), { recursive: true });

rmSync(path.join(resources, "voice"), { recursive: true, force: true });
mkdirSync(path.join(resources, "voice"), { recursive: true });
for (const name of ["pyproject.toml", "uv.lock"]) copyFileSync(path.join(root, "apps/voice", name), path.join(resources, "voice", name));

const uv = which("uv");
if (!uv) throw new Error("uv is not on the PATH. Install it (https://docs.astral.sh/uv/) so the app can carry it.");
copyFileSync(realpathSync(uv), path.join(resources, "bin/uv"));
chmodSync(path.join(resources, "bin/uv"), 0o755);
console.log(`[desktop] program, client, voice project and uv are in ${path.relative(root, tauri)}`);

function run(file, args, cwd) {
  const result = spawnSync(file, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${file} ${args.join(" ")} failed`);
}

function which(name) {
  const result = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}
