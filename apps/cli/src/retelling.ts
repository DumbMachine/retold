/**
 * What in the library is retold, as the reader chose in Settings. Retelling is the costly part of the library: the
 * model reads the whole text once to find its stories and once more to tell them, so it is not done unasked.
 *
 *   all      everything added is retold as soon as its text is here.
 *   chosen   only what the reader pressed Retell on. The rest plays in its original words. This is the default.
 *   none     nothing is retold.
 *
 * The daily issue is not part of this: it is written from the feeds whatever is chosen here.
 */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const RETELLING = ["all", "chosen", "none"] as const;
export type Retelling = (typeof RETELLING)[number];

export function isRetelling(value: unknown): value is Retelling {
  return RETELLING.includes(value as Retelling);
}

export async function readRetelling(root: string): Promise<Retelling> {
  try {
    const value = JSON.parse(await readFile(path.join(root, "retelling.json"), "utf8")) as { mode?: unknown };
    if (isRetelling(value.mode)) return value.mode;
  } catch {
    // Not chosen yet.
  }
  return "chosen";
}

export async function saveRetelling(mode: Retelling, root: string): Promise<void> {
  const file = path.join(root, "retelling.json");
  await mkdir(root, { recursive: true });
  const temp = `${file}.${process.pid}.partial`;
  await writeFile(temp, `${JSON.stringify({ mode })}\n`);
  await rename(temp, file);
}
