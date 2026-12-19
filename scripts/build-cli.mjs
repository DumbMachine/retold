import { cp, mkdir } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vp = path.join(root, "node_modules/.bin/vp");
const cliDir = path.join(root, "apps/cli");

await run(vp, ["pack"], { cwd: cliDir, env: { ...process.env, HELLO_PACK_EXE: "" } });
await copyClient(path.join(cliDir, "dist/client"));

async function copyClient(target) {
  const webDist = path.join(root, "apps/web/dist");
  await mkdir(path.dirname(target), { recursive: true });
  await cp(webDist, target, { recursive: true });
  console.log(`[cli] copied web client to ${path.relative(root, target)}`);
}

function run(file, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { ...options, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(file)} exited with code ${code}`));
    });
  });
}
