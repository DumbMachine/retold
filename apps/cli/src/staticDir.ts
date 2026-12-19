import { existsSync } from "node:fs";
import path from "node:path";

import { nativeExecutableDir, runtimeKind } from "./runtime.ts";

function hasIndex(dir: string): boolean {
  return existsSync(path.join(dir, "index.html"));
}

/**
 * The built UI sits next to the program:
 * - Node bundle: `dist/client` (copied beside `dist/bin.mjs`)
 * - Native executable: `client` beside the real binary
 * - Source: `apps/web/dist` while developing from TypeScript
 * - The Mac app (apps/desktop) says where with HELLO_CLIENT_DIR, since its UI sits in the bundle's Resources
 */
export function resolveStaticDir(): string {
  const entry = process.argv[1];
  const here = path.dirname(path.resolve(entry && entry.length > 0 ? entry : "."));
  const candidates = [
    path.join(here, "client"),
    path.resolve(here, "../../web/dist"),
  ];
  if (runtimeKind() === "native") {
    candidates.unshift(path.join(nativeExecutableDir(), "client"));
  }
  const given = process.env.HELLO_CLIENT_DIR?.trim();
  if (given) candidates.unshift(path.resolve(given));

  for (const dir of candidates) {
    if (hasIndex(dir)) return dir;
  }

  throw new Error("Web client not found. Run pnpm build so apps/web/dist can be copied next to the CLI.");
}
