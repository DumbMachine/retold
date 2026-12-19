import { spawn } from "node:child_process";
import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const vp = path.join(root, "node_modules/.bin/vp");
const cliDir = path.join(root, "apps/cli");
const exeDir = path.join(cliDir, "dist-exe");
const executableName = process.platform === "win32" ? "hello.exe" : "hello";
const fuse = "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2";

await run(vp, ["run", "--filter", "@hello/web", "build"], { cwd: root });
await run(vp, ["pack"], {
  cwd: cliDir,
  env: { ...process.env, HELLO_PACK_EXE: "1" },
});

const bundle = await findBundle();
const blob = path.join(exeDir, "sea-prep.blob");
const configPath = path.join(exeDir, "sea-config.json");
await writeFile(
  configPath,
  `${JSON.stringify({ main: path.relative(exeDir, bundle), output: "sea-prep.blob", disableExperimentalSEAWarning: true, useCodeCache: false }, null, 2)}\n`,
);
await run(process.execPath, ["--experimental-sea-config", configPath], { cwd: exeDir });

const executable = path.join(exeDir, executableName);
await copyFile(realpathSync(process.execPath), executable);
if (process.platform === "darwin") {
  await run("codesign", ["--remove-signature", executable]);
}
await run(process.execPath, postjectArgs(executable, blob), { cwd: root });
if (process.platform === "darwin") {
  await run("codesign", ["--sign", "-", executable]);
}
await copyClient(path.join(exeDir, "client"));
await rm(blob, { force: true });
await rm(configPath, { force: true });
console.log(`[cli] native executable ${path.relative(root, executable)}`);

async function findBundle() {
  for (const name of ["bin.cjs", "bin.js", "bin.mjs"]) {
    const candidate = path.join(exeDir, name);
    try {
      await readFile(candidate);
      return candidate;
    } catch {
      // try the next name tsdown might emit
    }
  }
  throw new Error("vp pack did not write dist-exe/bin.cjs");
}

function postjectArgs(executable, blob) {
  const postject = path.join(root, "node_modules/postject/dist/cli.js");
  const args = [postject, executable, "NODE_SEA_BLOB", blob, "--sentinel-fuse", fuse];
  if (process.platform === "darwin") args.push("--macho-segment-name", "NODE_SEA");
  return args;
}

async function copyClient(target) {
  const webDist = path.join(root, "apps/web/dist");
  await mkdir(path.dirname(target), { recursive: true });
  await cp(webDist, target, { recursive: true });
  console.log(`[cli] copied web client to ${path.relative(root, target)}`);
}

function run(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { ...options, stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${path.basename(file)} exited with code ${code}`));
    });
  });
}
