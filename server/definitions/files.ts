import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** What each definition file says, as one short mark. Two servers with the same marks run the same rules. */
export type Marks = Record<string, string>;

export function marksOf(dir: string): Marks {
  let files: string[];
  try {
    files = readdirSync(dir, { recursive: true, encoding: "utf8" });
  } catch {
    return {};
  }
  const own = files.map((file) => file.replaceAll("\\", "/")).filter((file) => /\.(ts|tsx|js)$/.test(file) && !file.endsWith(".d.ts") && !file.includes("node_modules/"));
  // The same file checked out on Windows has other line ends.
  return Object.fromEntries(own.toSorted().map((file) => [file, Bun.hash(readFileSync(join(dir, file), "utf8").replaceAll("\r\n", "\n")).toString(36)]));
}

/** The files that are not the same on both sides. */
export const differing = (a: Marks, b: Marks) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((file) => a[file] !== b[file]).toSorted();
