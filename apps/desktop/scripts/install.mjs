// Builds the Mac app and puts it in /Applications in place of the one there: quits a running Retold first
// (Quit stops its program and voice), copies the new one over, and opens it. Data in ~/.hello is not touched.
// --no-build installs what the last build made.
import { spawnSync } from "node:child_process";
import { existsSync, rmSync, cpSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.resolve(here, "..");
const built = path.join(desktop, "src-tauri/target/release/bundle/macos/Retold.app");
const target = "/Applications/Retold.app";

if (!process.argv.includes("--no-build")) run("pnpm", ["build"], desktop);
if (!existsSync(built)) throw new Error("No Retold.app was built. Run pnpm build:mac first.");

spawnSync("osascript", ["-e", 'if application "Retold" is running then tell application "Retold" to quit'], { stdio: "inherit" });
for (let waited = 0; waited < 10_000 && running(); waited += 250) spawnSync("sleep", ["0.25"]);

rmSync(target, { recursive: true, force: true });
cpSync(built, target, { recursive: true, verbatimSymlinks: true });
run("open", [target], desktop);
console.log(`[desktop] installed ${target}`);

function running() {
  return spawnSync("pgrep", ["-f", "Retold.app/Contents/MacOS/"]).status === 0;
}

function run(file, args, cwd) {
  const result = spawnSync(file, args, { cwd, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`${file} ${args.join(" ")} failed`);
}
