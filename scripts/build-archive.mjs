import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(root, "apps/cli/package.json"), "utf8"));
const version = pkg.version;
const key = `${process.platform}-${process.arch}`;
const executableName = process.platform === "win32" ? "hello.exe" : "hello";
const executable = path.join(root, "apps/cli/dist-exe", executableName);
const client = path.join(root, "apps/cli/dist-exe/client/index.html");

if (!existsSync(executable) || !existsSync(client)) {
  console.error("Run pnpm build:exe first.");
  process.exit(1);
}

const releaseDir = path.join(root, "release");
const stage = path.join(releaseDir, ".stage");
const folderName = `hello-${version}-${key}`;
const archiveName = `${folderName}.tar.gz`;
rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, folderName), { recursive: true });
cpSync(executable, path.join(stage, folderName, executableName));
cpSync(path.join(root, "apps/cli/dist-exe/client"), path.join(stage, folderName, "client"), {
  recursive: true,
});

const archive = path.join(releaseDir, archiveName);
rmSync(archive, { force: true });
const tar = spawnSync("tar", ["-czf", archive, "-C", stage, folderName], { stdio: "inherit" });
if (tar.status !== 0) process.exit(tar.status ?? 1);

const hash = createHash("sha256").update(readFileSync(archive)).digest("hex");
writeFileSync(path.join(releaseDir, "SHA256SUMS"), `${hash}  ${archiveName}\n`);
rmSync(stage, { recursive: true, force: true });
console.log(`[archive] ${archive}`);
console.log(`[archive] ${hash}`);
