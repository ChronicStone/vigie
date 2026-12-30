/** One app of `test/apps`, installed as npm gives it, far from this checkout, and run with its own scripts. */
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { freePort } from "../../integration/command.ts";

const apps = join(import.meta.dir, "..");
const packages = join(apps, "../../packages");
type Manifest = { scripts: Record<string, string>; dependencies: Record<string, string>; overrides?: Record<string, string> };

/** Every package of ours as npm would get it. They are built already. */
export function pack(): string {
  const folder = mkdtempSync(join(tmpdir(), "vigie-packed-"));
  for (const name of readdirSync(packages)) {
    const { success, stderr } = Bun.spawnSync([process.execPath, "pm", "pack", "--ignore-scripts", "--filename", join(folder, `${name}.tgz`)], { cwd: join(packages, name) });
    if (!success) throw new Error(`${name} is not packed: ${stderr}`);
  }
  return folder;
}

/** The same command, for Bun. */
const forBun = (command: string) => command.replace(/\bnode( --import)?(?= )/, (_, isBefore) => `${process.execPath}${isBefore ? " --preload" : ""}`);

export async function prepare(name: string, packed: string, env: Record<string, string>, isOnBun = false) {
  const folder = join(mkdtempSync(join(tmpdir(), `vigie-app-`)), name);
  cpSync(join(apps, name), folder, { recursive: true, filter: (path) => !/node_modules|\.output|\.next|\/dist$/.test(path.slice(apps.length)) });
  const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8")) as Manifest;
  // What nobody has on npm yet.
  manifest.overrides = Object.fromEntries(readdirSync(packages).map((one) => [`@vigiejs/${one}`, `file:${join(packed, `${one}.tgz`)}`]));
  for (const one of Object.keys(manifest.dependencies)) if (manifest.overrides[one]) manifest.dependencies[one] = manifest.overrides[one]!;
  if (isOnBun) for (const one of ["start", "worker"]) if (manifest.scripts[one]) manifest.scripts[one] = forBun(manifest.scripts[`${one}:bun`] ?? manifest.scripts[one]);
  writeFileSync(join(folder, "package.json"), JSON.stringify(manifest, null, 2));
  mkdirSync(join(folder, "logs"));

  const { PATH, HOME, TMPDIR = tmpdir() } = process.env;
  const port = freePort();
  // What the app asks to be set, as its host would.
  const example = join(folder, ".env.example");
  const own = existsSync(example) ? parseEnv(readFileSync(example, "utf8")) : {};
  const all = { ...own, PATH: `${join(folder, "node_modules/.bin")}:${PATH}`, HOME: HOME!, TMPDIR, NODE_ENV: "production", PORT: String(port), ...env };
  /** The end of it: an app that says one thing in a loop fills the disk before it is read. */
  const said = (script: string) => {
    const file = join(folder, "logs", script);
    const from = Math.max(0, statSync(file).size - 100_000);
    const text = Buffer.alloc(statSync(file).size - from);
    const open = openSync(file, "r");
    readSync(open, text, 0, text.length, from);
    closeSync(open);
    return text.toString();
  };

  async function once(script: string, command: string[]) {
    const log = openSync(join(folder, "logs", script), "a");
    const code = await Bun.spawn(command, { cwd: folder, env: script === "install" ? { ...all, NODE_ENV: "development" } : all, stdout: log, stderr: log }).exited;
    closeSync(log);
    if (code) throw new Error(`${name}: ${script} ended with ${code}\n${said(script).slice(-4_000)}`);
  }
  await once("install", [process.execPath, "install", "--ignore-scripts"]);
  if (manifest.scripts.build) await once("build", ["sh", "-c", manifest.scripts.build]);

  const url = `http://127.0.0.1:${port}`;
  const running: Record<string, Bun.Subprocess> = {};
  return {
    url,
    said,
    /** `start`, and `worker` when it is a process of its own. */
    async start() {
      if (manifest.scripts.migrate) await once("migrate", ["sh", "-c", manifest.scripts.migrate]);
      for (const script of ["worker", "start"].filter((one) => manifest.scripts[one])) {
        const log = openSync(join(folder, "logs", script), "a");
        // The shell of Linux stays between, and would be the only one that is told to stop.
        const command = manifest.scripts[script]!;
        running[script] = Bun.spawn(["sh", "-c", command.includes("exec ") ? command : `exec ${command}`], { cwd: folder, env: all, stdout: log, stderr: log });
        closeSync(log);
      }
      for (let i = 0; !(await fetch(url).then((answer) => answer.ok, () => false)); i++) {
        if (i > 300 || running.start!.exitCode !== null) throw new Error(`${name} does not answer:\n${said("start").slice(-4_000)}`);
        await Bun.sleep(100);
      }
    },
    /** As a host does it: the signal, and nothing else. */
    async stop() {
      const began = Date.now();
      for (const one of Object.values(running)) one.kill("SIGTERM");
      const left = setTimeout(() => Object.values(running).forEach((one) => one.kill("SIGKILL")), 15_000);
      await Promise.all(Object.values(running).map((one) => one.exited));
      clearTimeout(left);
      return { ms: Date.now() - began, codes: Object.fromEntries(Object.entries(running).map(([script, { exitCode, signalCode }]) => [script, signalCode ?? exitCode])) };
    },
    lines: () => ["worker", "start"].filter((script) => existsSync(join(folder, "logs", script))).map(said).join("\n"),
    remove() {
      if (process.env.KEEP) return void console.log(`kept: ${folder}`);
      for (const one of Object.values(running)) one.kill("SIGKILL");
      rmSync(join(folder, ".."), { recursive: true, force: true });
    },
  };
}
export type App = Awaited<ReturnType<typeof prepare>>;
