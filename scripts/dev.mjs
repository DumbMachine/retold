import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const apiPort = process.env.HELLO_API_PORT ?? "4173";
const apiOrigin = `http://127.0.0.1:${apiPort}`;

const api = spawn(
  process.execPath,
  ["--experimental-strip-types", "apps/cli/src/bin.ts", "--no-open", "--host", "127.0.0.1", "--port", apiPort],
  { cwd: root, stdio: "inherit", env: process.env },
);

let apiCode = null;
api.on("exit", (code) => {
  apiCode = code ?? 0;
});

try {
  await waitForApi(apiOrigin);
} catch (error) {
  api.kill("SIGTERM");
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}

const web = spawn(path.join(root, "node_modules/.bin/vp"), ["run", "--filter", "@hello/web", "dev"], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, HELLO_API_ORIGIN: apiOrigin },
});

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  api.kill("SIGTERM");
  web.kill("SIGTERM");
  process.exit(code);
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));
web.on("exit", (code) => stop(code ?? 0));
api.on("exit", () => {
  if (!stopping) stop(apiCode ?? 1);
});

async function waitForApi(origin) {
  const deadline = Date.now() + 20_000;
  let detail = "did not respond";
  while (Date.now() < deadline) {
    if (apiCode !== null) {
      throw new Error(`The API exited before it was ready (code ${apiCode}).`);
    }
    try {
      const response = await fetch(`${origin}/api/hello`);
      if (response.ok) return;
      detail = `returned HTTP ${response.status}`;
    } catch (error) {
      detail = error instanceof Error ? error.message : "unreachable";
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`The API at ${origin} ${detail}.`);
}
