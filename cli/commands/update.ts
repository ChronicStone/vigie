/** `vigie update`: every @vigiejs package of a repository at one version, wherever its number is written. A server has deploy/update.sh. */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { foldersOf, LOCKFILES, type Manager, managerOf, topOf } from "../apps.ts";
import { ENDS, Misused } from "../ending.ts";
import { inOrder } from "../versions.ts";
import { bold, dim, itsOutput, ok, told, VIGIE } from "../say.ts";
import { USUAL } from "./definitions.ts";
import { versionOfServer } from "./server-version.ts";

type Asked = { version?: string; check?: boolean; url?: string; token?: string };
type Written = { file: string; name: string; range: string };

/** A number, with what may stand before it. Whatever else is there says where the package is, not which one: "workspace:*", "catalog:". */
const RANGE = /^([\^~]?)\d+(?:\.(?:\d+|x|\*)){0,2}(?:-[\w.]+)?$/;
const POINTS_ELSEWHERE = /^(?:workspace|catalog|file|link|portal|patch|git|https?):/;
/** `"@vigiejs/sdk": "^2.3.0"`, in a package.json and in the catalogs of one. Only the range changes, so the file keeps its shape. */
const IN_JSON = /("(@vigiejs\/[\w-]+)"\s*:\s*")([^"]*)(?=")/g;
/** The same in the catalogs of pnpm and Yarn. */
const IN_YAML = /^(\s*["']?(@vigiejs\/[\w-]+)["']?\s*:\s*["']?)([^"'\s#]+)/gm;
/** What a library asks of the app that uses it is a choice of its own. */
const OF_OTHERS = /"peerDependencies"\s*:\s*\{[^}]*\}/g;
const CATALOGS = ["pnpm-workspace.yaml", ".yarnrc.yml"];

/** Gives each range that is written in a file, and writes back what it is told. */
function ranges(root: string, file: string, to: (written: Written) => string) {
  const path = join(root, file);
  const source = readFileSync(path, "utf8");
  const isJson = file.endsWith(".json");
  const kept = isJson ? [...source.matchAll(OF_OTHERS)].map(({ index, 0: text }) => [index, index + text.length] as const) : [];
  const next = source.replace(isJson ? IN_JSON : IN_YAML, (whole, before: string, name: string, range: string, at: number) => (kept.some(([start, end]) => at > start && at < end) ? whole : before + to({ file, name, range })));
  if (next !== source) writeFileSync(path, next);
}

/** Every version of Vigie that npm has. All its packages have one number, and this one is published last. */
async function published(): Promise<string[]> {
  const registry = (process.env.npm_config_registry ?? "https://registry.npmjs.org").replace(/\/$/, "");
  const answer = await fetch(`${registry}/@vigiejs%2fcli`, { headers: { accept: "application/vnd.npm.install-v1+json" }, signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!answer?.ok) throw new Error(`${registry} did not say which versions there are. Nothing was changed.`);
  return Object.keys((await answer.json() as { versions: object }).versions).toSorted(inOrder);
}

const major = (version: string) => Number(version.split(".")[0]);
const minor = (version: string) => Number(version.split(".")[1] ?? 0);
/** Any 2.x of the packages works with any 2.x of the server. What came with a later minor is a word that the server does not know. */
const isTaken = (version: string, by: string) => major(version) < major(by) || (major(version) === major(by) && minor(version) <= minor(by));

export type Doing = {
  install(manager: Manager, root: string): boolean;
  /** Reads the definitions of this repository with the version that was installed. False: something in them is wrong now. */
  check(root: string, folders: readonly string[], version: string): boolean;
};
const onWindows = process.platform === "win32";
const DOING: Doing = {
  install: (manager, root) => spawnSync(manager, ["install"], { cwd: root, stdio: itsOutput(), shell: onWindows }).status === 0,
  check: (root, folders, version) =>
    folders.map((folder) => join(root, folder)).filter((folder) => USUAL.some((each) => each !== "definitions" && existsSync(join(folder, each)))).every((folder) => {
      // The one that was just installed, and not this one: it is the one your CI will run.
      const own = [folder, root].map((at) => join(at, "node_modules/@vigiejs/cli")).find((at) => existsSync(join(at, "package.json")));
      const { bin } = own ? (JSON.parse(readFileSync(join(own, "package.json"), "utf8")) as { bin: Record<string, string> }) : { bin: {} };
      const { status } = own ? spawnSync(process.execPath, [join(own, Object.values(bin)[0]!), "check"], { cwd: folder, stdio: itsOutput() }) : spawnSync("npx", ["--yes", `@vigiejs/cli@${version}`, "check"], { cwd: folder, stdio: itsOutput(), shell: onWindows });
      // A Vigie that is away, or that says no, says nothing of these files.
      return status !== ENDS.wrong;
    }),
};

/** What the files said before the last update, and what it made of them. In a folder that git leaves out. */
type Kept = { to: string; before: Record<string, string | null>; after: Record<string, string | null> };
const keptAt = (root: string) => join(root, "node_modules/.cache/vigie/update.json");
const contents = (root: string, files: readonly string[]) => Object.fromEntries(files.map((file) => [file, existsSync(join(root, file)) ? readFileSync(join(root, file), "latin1") : null]));
function putBack(root: string, files: Kept["before"]) {
  for (const [file, content] of Object.entries(files)) {
    if (content === null) rmSync(join(root, file), { force: true });
    else writeFileSync(join(root, file), content, "latin1");
  }
}

/** All the files that say which version is used, and the folders they are in. */
function manifestsOf(root: string) {
  const folders = foldersOf(root);
  return { folders, files: [...folders.map((folder) => join(folder, "package.json")), ...CATALOGS].filter((file) => existsSync(join(root, file))) };
}

/** Installs and checks what the files say now. When either fails, they say again what they said before. */
function settle(root: string, version: string, before: Kept["before"], { install, check }: Doing): boolean {
  const manager = managerOf(root);
  const installed = install(manager, root);
  if (installed && check(root, manifestsOf(root).folders, version)) return true;
  putBack(root, before);
  if (installed) install(manager, root);
  console.log(`\n${installed ? `Your definitions do not pass with ${version}` : `${manager} did not install ${version}`}. What is wrong is above. Your files are what they were.`);
  return false;
}

export async function update(from: string, { version, check, url, token }: Asked, doing: Partial<Doing> = {}): Promise<number> {
  const root = topOf(from);
  if (!root) throw new Misused("There is no package.json here. On a server, Vigie itself is updated by deploy/update.sh.");
  const does = { ...DOING, ...doing };
  if (version === "back") return back(root, does);
  const { files } = manifestsOf(root);
  const found: Written[] = [];
  for (const file of files) ranges(root, file, (written) => (found.push(written), written.range));
  const mine = found.filter(({ range }) => RANGE.test(range));
  const others = found.filter(({ range }) => !RANGE.test(range) && !POINTS_ELSEWHERE.test(range));
  if (!found.length) throw new Misused(`No package.json here has a package of Vigie. To connect an app: ${VIGIE} init`);

  const wanted = version?.replace(/^v/, "");
  const known = await published();
  if (wanted && !known.includes(wanted)) throw new Misused(`There is no version ${wanted}. The newest is ${known.at(-1)}.`);
  const server = url ? await versionOfServer({ url, token }) : undefined;
  const runs = typeof server === "string" ? server : undefined;
  const full = known.filter((each) => !each.includes("-"));
  const newest = Math.max(...mine.map(({ range }) => Number(/\d+/.exec(range)![0])));
  // A new major version may ask something of you, so it is only taken by its number.
  const first = mine.length ? full.filter((each) => major(each) === newest) : full;
  const to = wanted ?? (runs ? first.filter((each) => isTaken(each, runs)) : first).at(-1);
  if (!to) throw new Error(runs && first.length ? `No version ${newest} of the packages is for a Vigie that runs ${runs}. Update the server first.` : `npm has no version ${newest} of Vigie.`);

  // Nothing goes back by itself, whether npm has that version or not: only a version that somebody typed may be lower.
  const lowest = ({ range }: Written) => range.replace(/^[\^~]/, "").replace(/[x*]/g, "0");
  const isHigher = (each: Written) => !wanted && inOrder(lowest(each), to) > 0;
  const written = (each: Written) => (isHigher(each) ? each.range : `${RANGE.exec(each.range)![1]}${to}`);
  const behind = mine.filter((each) => written(each) !== each.range);
  const wide = Math.max(0, ...behind.map(({ name }) => name.length));
  for (const each of behind) console.log(`  ${each.name.padEnd(wide)}  ${each.range} → ${bold(written(each))}  ${dim(each.file)}`);
  for (const { file, name, range } of others) console.log(`  ${name} is "${range}" in ${file}, and stays so`);
  const higher = mine.filter(isHigher);
  for (const { file, name, range } of higher) console.log(`  ${name} is ${range} in ${file}, which is newer than ${to}, and stays so`);
  told({ to, server: runs, changes: behind.map((each) => ({ ...each, to: written(each) })) });

  const there = higher.length ? `Nothing to update: ${to} is the newest${runs ? " that your Vigie takes" : ""}` : `Every package is at ${to}`;
  let works = true;
  if (check) console.log(behind.length ? `\nTo do it: ${VIGIE} update${wanted ? ` ${wanted}` : ""}` : there);
  else if (!behind.length) ok(there);
  else {
    const touched = [...new Set(behind.map(({ file }) => file)), ...LOCKFILES];
    const before = contents(root, touched);
    for (const file of new Set(behind.map((each) => each.file))) ranges(root, file, (each) => (RANGE.test(each.range) ? written(each) : each.range));
    works = settle(root, to, before, does);
    told({ updated: works });
    if (works) {
      mkdirSync(dirname(keptAt(root)), { recursive: true });
      writeFileSync(keptAt(root), JSON.stringify({ to, before, after: contents(root, touched) } satisfies Kept));
      ok(`${higher.length ? "The others are" : "Every package is"} at ${to}. To undo it: ${VIGIE} update back`);
    }
  }
  const last = first.at(-1);
  if (!wanted && last && inOrder(last, to) > 0) console.log(`${last} is out, and your Vigie runs ${runs}. Update the server first.`);
  const next = full.at(-1);
  if (!wanted && next && major(next) > major(to)) console.log(`${next} is out too, a new major version: ${VIGIE} update ${next}`);
  if (url && server) compare([to, ...higher.map(lowest)].toSorted(inOrder).at(-1)!, url, server);
  return works ? ENDS.done : ENDS.wrong;
}

/** Undoes the last update: the files as they were, unless somebody changed one since. Then only the versions of Vigie go back. */
function back(root: string, does: Doing): number {
  if (!existsSync(keptAt(root))) throw new Misused("There is no update to undo here. To go to a version: vigie update 2.3.0");
  const { to, before, after } = JSON.parse(readFileSync(keptAt(root), "utf8")) as Kept;
  const files = Object.keys(before);
  const now = contents(root, files);
  for (const file of files) {
    if (now[file] === after[file]) putBack(root, { [file]: before[file]! });
    else if (now[file] !== null && !(LOCKFILES as readonly string[]).includes(file)) {
      const was = new Map([...before[file]!.matchAll(file.endsWith(".json") ? IN_JSON : IN_YAML)].map(([, , name, range]) => [name!, range!]));
      ranges(root, file, ({ name, range }) => was.get(name) ?? range);
    }
  }
  if (!settle(root, "the version before", now, does)) return ENDS.wrong;
  rmSync(keptAt(root));
  ok(`Every package is what it was before ${to}`);
  return ENDS.done;
}

function compare(packages: string, url: string, version: Awaited<ReturnType<typeof versionOfServer>>) {
  if (typeof version !== "string") return console.log(`Your Vigie at ${url}: ${version.why}`);
  const order = inOrder(version, packages);
  if (order === 0) ok(`Your Vigie runs ${version} too`);
  else if (order < 0) console.log(`Your Vigie runs ${bold(version)}, which is older. On its server: deploy/update.sh`);
  else console.log(`Your Vigie runs ${bold(version)}, which is newer`);
}
