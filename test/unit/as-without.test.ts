/** An app that is followed does what it does without Vigie. */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { standIn } from "../fixtures/traces.ts";

const root = join(import.meta.dir, "../..");
const RUNS = [["Node.js", "node", "--import"], ["Bun", process.execPath, "--preload"]] as const;
/** What it wrote and how it ended, with Vigie and without. */
async function ran(code: string, [run, preload]: readonly [string, string], isFollowed: boolean, during?: (app: Bun.Subprocess<"ignore", "pipe", "pipe">) => unknown) {
  const folder = mkdtempSync(join(tmpdir(), "vigie-as-"));
  const vigie = standIn();
  writeFileSync(join(folder, "app.mjs"), code);
  try {
    const app = Bun.spawn([run, ...(isFollowed ? [preload, join(root, "packages/sdk/build/register.js")] : []), join(folder, "app.mjs")], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", ...(isFollowed && { VIGIE_SERVICE: "shop", VIGIE_URL: vigie.url }) }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    await during?.(app);
    const [out, wrong] = await Promise.all([new Response(app.stdout).text(), new Response(app.stderr).text()]);
    return { out, wrong, code: await app.exited, signal: app.signalCode, events: vigie.events };
  } finally {
    await vigie.stop();
    rmSync(folder, { recursive: true, force: true });
  }
}

test.each(RUNS)("console.trace shows the frames of the app alone, under %s", async (_, run, preload) => {
  const code = `function weigh() { console.trace("Where %s", "it is", { shelf: 1 }); console.trace(); console.group("in"); console.trace("again"); }\nweigh();\n`;
  const [alone, followed] = [await ran(code, [run, preload], false), await ran(code, [run, preload], true)];
  const shown = (wrong: string) => wrong.replace(/\/\S*vigie-as-\w+/g, "");
  expect(shown(followed.out + followed.wrong)).toBe(shown(alone.out + alone.wrong));
  expect(followed.events.find(({ message }) => String(message).includes("Where it is"))).toBeDefined();
}, 30_000);

test.each(RUNS)("a file of 50 MB that is written holds nothing up, under %s", async (_, run, preload) => {
  const code = `const file = new Uint8Array(50_000_000).fill(32); file[file.length - 1] = 10;
await new Promise((done) => process.stdout.write(file.subarray(0, 1), done));
const at = process.cpuUsage();
const over = new Promise((done) => process.stdout.write(file, done));
process.stderr.write(String(process.cpuUsage(at).user / 1_000));
await over;`;
  const [alone, followed] = [await ran(code, [run, preload], false), await ran(code, [run, preload], true)];
  expect(followed.out.length).toBe(alone.out.length);
  expect(Number(followed.wrong) - Number(alone.wrong)).toBeLessThan(40);
  expect(followed.events).toContainEqual(expect.objectContaining({ "log.size": 50_000_001 }));
}, 60_000);

test.each(RUNS)("an app that is told twice to stop hears it twice, under %s", async (_, run, preload) => {
  const code = `let times = 0;
process.on("SIGTERM", () => { times++; if (times === 1) setTimeout(() => { console.log("told " + times); process.exit(0); }, 1_500); });
setInterval(() => {}, 1_000);
console.log("up");`;
  const { out, code: ended } = await ran(code, [run, preload], true, async (app) => {
    await Bun.sleep(3_000);
    app.kill("SIGTERM");
    await Bun.sleep(300);
    app.kill("SIGTERM");
  });
  expect({ out, ended }).toEqual({ out: "up\ntold 2\n", ended: 0 });
}, 30_000);
