/** What an app imports is followed on the oldest Node.js that each package takes, and on Bun, also when the app has a loader of its own. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { pack } from "../apps/run/app.ts";
import { install, run } from "./run.ts";

const { PACKED } = process.env;
const cache = join(import.meta.dir, "../../node_modules/.cache/vigie");
/** The first that `engines` of the SDK and of `@vigiejs/nestjs` allow. */
const OLDEST = ["20.19.0", "22.12.0"];

/** Of nodejs.org, kept for the next run. */
async function nodeOf(version: string) {
  const name = `node-v${version}-${platform()}-${arch()}`;
  const node = join(cache, name, "bin/node");
  if (existsSync(node)) return node;
  mkdirSync(cache, { recursive: true });
  const archive = await fetch(`https://nodejs.org/dist/v${version}/${name}.tar.gz`);
  if (!archive.ok) throw new Error(`Node.js ${version} is not there: ${archive.status}`);
  const { success, stderr } = Bun.spawnSync(["tar", "-xz", "-C", cache, `${name}/bin/node`], { stdin: await archive.bytes() });
  if (!success) throw new Error(String(stderr));
  return node;
}

let folder = "";
const nodes: Record<string, string> = { now: "node" };
beforeAll(async () => {
  const packed = PACKED ?? pack();
  await Promise.all([install("imports", packed).then((at) => (folder = at)), ...OLDEST.map(async (version) => (nodes[version] = await nodeOf(version)))]);
  if (!PACKED) rmSync(packed, { recursive: true, force: true });
}, 180_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const OURS = ["--import", "@vigiejs/sdk/register"];
const TSX = ["--import", "tsx"];
const THEIRS = ["--import", "./theirs.mjs"];
const WAYS: Record<string, { args: string[]; env?: Record<string, string>; theirs?: true }> = {
  alone: { args: OURS },
  "tsx, then ours": { args: [...TSX, ...OURS], env: { WORDS: "./words.ts" } },
  "ours, then tsx": { args: [...OURS, ...TSX], env: { WORDS: "./words.ts" } },
  "import-in-the-middle, then ours": { args: [...THEIRS, ...OURS], theirs: true },
  "ours, then import-in-the-middle": { args: [...OURS, ...THEIRS], theirs: true },
};

/** What the shop answered, what it printed, and whether a word is anywhere in what left. */
async function followed(command: string[], env: Record<string, string> = {}) {
  let [text, printed] = ["", ""];
  const { answers } = await run(folder, { command, env, asks: [{ of: "shop", path: "/cups/7" }] }, undefined, (kept, said) => ([text, printed] = [JSON.stringify([kept.traces, kept.said, kept.logs]), said]));
  return { answers, printed, has: (word: string) => text.includes(word) };
}

for (const version of [...OLDEST, "now"])
  test.concurrent.each(Object.entries(WAYS))(`Node.js ${version}: %s`, async (_, { args, env, theirs }) => {
    const { answers, has, printed } = await followed([nodes[version]!, ...args, "shop.mjs"], env);
    expect(answers).toEqual({ "shop /cups/7": "200 blue" });
    expect({ request: has("GET /cups/:id"), express: has("request handler - /cups/:id"), logger: has("a cup was asked for"), theirs: printed.includes("theirs is told of express") }).toEqual({ request: true, express: true, logger: true, theirs: Boolean(theirs) });
  }, 60_000);

test.concurrent.each([["alone", []], ["with a loader of its own", ["--preload", "./plugin.ts"]]])("Bun: %s", async (_, args) => {
  const { answers, has } = await followed([process.execPath, "--preload", "@vigiejs/sdk/register", ...args, "shop.mjs"], args.length ? { WORDS: "./cup.words" } : {});
  expect(answers).toEqual({ "shop /cups/7": "200 blue" });
  // Nothing says there which route it is of: Express is not told of, and is not given.
  expect({ request: has("/cups/7"), logger: has("a cup was asked for") }).toEqual({ request: true, logger: true });
}, 60_000);
