import { spawn } from "node:child_process";
import type { AddressInfo } from "node:net";

import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";

import { stopEngine } from "./engine.ts";
import { runtimeKind } from "./runtime.ts";
import { startServer } from "./server.ts";

// pi-ai loads each provider's sign-in code with an import() the bundler cannot follow, so the single-file
// build (the executable and the Mac app) found the Claude Code and Codex sign-ins but could not use them.
// Registering the flows here puts them in the bundle; from source it changes nothing.
registerBunOAuthFlows();

const noOpen = process.argv.includes("--no-open");
const host = readFlag("--host") ?? "127.0.0.1";
const port = Number(readFlag("--port") ?? process.env.PORT ?? 4173);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error(`Invalid port: ${readFlag("--port") ?? process.env.PORT}`);
}

// The voice process belongs to this one. It stops when this does.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.once(signal, () => {
    stopEngine();
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

void startServer({ host, port })
  .then((server) => {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("Server did not bind to a TCP port.");
    }

    const url = `http://${host}:${(address as AddressInfo).port}`;
    console.log(`hello (${runtimeKind()}) ${url}`);

    if (!noOpen) {
      openUrl(url);
    }
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function openUrl(target: string): void {
  const command = openCommand(target);
  const child = spawn(command.file, command.args, { detached: true, stdio: "ignore" });
  child.on("error", () => {
    console.error(`Open ${target} in a browser.`);
  });
  child.unref();
}

function openCommand(target: string): { readonly file: string; readonly args: readonly string[] } {
  switch (process.platform) {
    case "darwin":
      return { file: "open", args: [target] };
    case "win32":
      return { file: "cmd", args: ["/c", "start", "", target] };
    case "aix":
    case "android":
    case "cygwin":
    case "freebsd":
    case "haiku":
    case "linux":
    case "netbsd":
    case "openbsd":
    case "sunos":
      return { file: "xdg-open", args: [target] };
    default: {
      const unreachable: never = process.platform;
      return unreachable;
    }
  }
}
