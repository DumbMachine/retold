import { realpathSync } from "node:fs";
import path from "node:path";

export type RuntimeKind = "node" | "native";

export function runtimeKind(): RuntimeKind {
  const base = path.basename(process.execPath).toLowerCase();
  if (base === "node" || base === "node.exe") return "node";
  return "native";
}

/** Directory that contains the single-executable, following the install symlink. */
export function nativeExecutableDir(): string {
  return path.dirname(realpathSync(process.execPath));
}
