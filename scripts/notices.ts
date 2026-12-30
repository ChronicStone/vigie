/**
 * The licences of what is inside each thing that leaves here, in THIRD_PARTY_NOTICES.md. The list is read from the builds, so
 * it names what they really hold.
 *
 *   bun run build && bun run notices     writes it
 *   bun run notices --check              only says whether it is still true, as the CI does
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const FILE = join(root, "THIRD_PARTY_NOTICES.md");
/** Above this line people write: code that was copied, prices, the image. Below it, only this script does. */
const LINE = '<!-- Below this line, "bun run notices" writes. -->';
/** Where `vite build` says what each half of the web app holds. */
export const INSIDE = (half: string) => join(root, `dist/inside.${half}.json`);

/** The folder of the library a file is of, from the root. undefined: it is ours. */
export function libraryOf(file: string): string | undefined {
  // What a tool of the build adds to it is of that tool.
  const tool = /^\0(vite|rolldown)\//.exec(file)?.[1];
  if (tool) return `node_modules/${tool}`;
  const folder = /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file.replace(/^\0/, ""))?.[0];
  return folder && (folder.startsWith("/") ? relative(root, folder) : folder.replace(/^(?:\.\.?\/)+/, ""));
}

type Library = { name: string; version: string; license: string; url: string; copyright: string[]; text: string; where: string[] };
const FILES = /^(?:licen[cs]e|copying|notice)(?:[.-].*)?$/i;
/** Who wrote it. "(c) You must retain" and "copyright statement(s)." are of the licences themselves, and stay there. */
const isCopyright = (line: string) => /^(?:portions )?copyright\b.*(?:\d{4}|\(c\)|©)/i.test(line) || /^(?:\(c\)|©)\s*\d{4}/i.test(line);

/** What a library asks to be said of it. */
export function noticeOf(folder: string): Omit<Library, "where"> {
  const about = JSON.parse(readFileSync(join(root, folder, "package.json"), "utf8")) as { name: string; version: string; license?: string; homepage?: string; author?: string | { name?: string }; repository?: string | { url?: string } };
  // Vite lists there what Vite itself is made of. A build holds some lines of Vite, and none of those.
  const ofItsOwn = (text: string) => (about.name === "vite" ? text.split(/^#+ Licenses of bundled/m)[0]! : text);
  const files = readdirSync(join(root, folder)).filter((name) => FILES.test(name) && !/\.(?:[cm]?[jt]s|json)$/.test(name)).toSorted();
  const lines = files.map((name) => ofItsOwn(readFileSync(join(root, folder, name), "utf8").replaceAll("\r\n", "\n")).trim()).join("\n\n").split("\n").map((line) => line.trimEnd());
  const author = typeof about.author === "string" ? about.author.replace(/\s*[<(].*$/, "") : about.author?.name;
  const url = (typeof about.repository === "string" ? about.repository : about.repository?.url) ?? about.homepage ?? "";
  return {
    name: about.name,
    version: about.version,
    license: (about.license ?? "").replace(/ License$/, ""),
    url: url.replace(/^git\+/, "").replace(/^(?:git|ssh):\/\/(?:git@)?/, "https://").replace(/^git@github\.com:/, "https://github.com/").replace(/^(?:github:)?([\w.-]+\/[\w.-]+)$/, "https://github.com/$1").replace(/\.git$/, ""),
    copyright: files.length ? lines.map((line) => line.trim()).filter(isCopyright) : [`Copyright (c) ${author ?? `the authors of ${about.name}`}`],
    text: lines.filter((line) => !isCopyright(line.trim()) && !/^#*\s*(?:the )?mit license(?: \(mit\))?$/i.test(line.trim())).join("\n").trim(),
  };
}

/** The same licence, however its lines are cut. */
const words = (text: string) => text.toLowerCase().replace(/[“”"'‘’`*]/g, "").replace(/\s+/g, " ").trim();

/** Each licence once, below the libraries that have it and who wrote them. */
export function written(libraries: readonly Library[]): string {
  const sorted = libraries.toSorted((a, b) => a.name.localeCompare(b.name, "en") || a.version.localeCompare(b.version, "en"));
  // A library with no file of its licence has the words that others give for the same one.
  const plain = (license: string) => sorted.find((each) => each.license === license && each.text)?.text ?? "";
  const groups = Map.groupBy(sorted, (each) => words(each.text || plain(each.license)));
  return [...groups.values()]
    .toSorted((a, b) => b.length - a.length || a[0]!.name.localeCompare(b[0]!.name, "en"))
    .map((group) => {
      const text = group.find((each) => each.text)?.text ?? plain(group[0]!.license);
      const missing = group.filter((each) => !each.text && !text);
      if (missing.length) throw new Error(`No text was found for the licence of ${missing.map(({ name, license }) => `${name} (${license || "none said"})`).join(", ")}.`);
      const names = group.map(({ name, version, url, where, copyright }) => [`- **${name}** ${version}, in ${where.join(" and ")}${url && `, ${url}`}`, ...new Set(copyright.map((line) => `  - ${line}`))].join("\n"));
      return `### ${[...new Set(group.map(({ license }) => license))].join(", ")}\n\n${names.join("\n")}\n\n~~~text\n${text}\n~~~`;
    })
    .join("\n\n");
}

type Meta = { outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }> };
/** What Bun puts in one file made from these. */
async function insideOf(...entrypoints: string[]) {
  const { metafile, success, logs } = await Bun.build({ entrypoints: entrypoints.map((path) => join(root, path)), root, target: "bun", metafile: true, throw: false });
  if (!success) throw new Error(logs.join("\n"));
  return Object.values((metafile as Meta).outputs).flatMap(({ inputs }) => Object.entries(inputs).flatMap(([file, { bytesInOutput }]) => (bytesInOutput ? [file] : [])));
}

async function bundled(): Promise<Library[]> {
  if (!existsSync(INSIDE("client")) || !existsSync(INSIDE("ssr"))) throw new Error("Build the web app first: bun run build");
  const web = ["client", "ssr"].flatMap((half) => JSON.parse(readFileSync(INSIDE(half), "utf8")) as string[]);
  const page = (await insideOf("packages/web/src/page/files/page.ts")).flatMap((file) => libraryOf(file) ?? []);
  // Its licence would have to be in @vigiejs/web, and the size of every page would show it too.
  if (page.length) throw new Error(`The script that @vigiejs/web adds to a page holds ${page.join(", ")}.`);
  const server = (await insideOf("cli/vigie.ts", "dist/server/server.js")).flatMap((file) => libraryOf(file) ?? []);
  const where = new Map<string, Set<string>>();
  for (const [place, folders] of [["the web app", web], ["the executable", server]] as const) for (const folder of folders) where.set(folder, (where.get(folder) ?? new Set()).add(place));
  return [...where].map(([folder, places]) => ({ ...noticeOf(folder), where: [...places] }));
}

/** The executable holds Bun, and Bun says itself what is in it. */
function bun() {
  const { packageManager } = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { packageManager: string };
  const version = packageManager.replace("bun@", "");
  const file = join(root, `scripts/licenses/bun-${version}.md`);
  if (!existsSync(file)) throw new Error(`Bun is ${version} now. Keep what it says of itself: curl -o ${relative(root, file)} https://raw.githubusercontent.com/oven-sh/bun/bun-v${version}/LICENSE.md, and remove the older one.`);
  return `## Bun ${version}\n\nThe executable and the image hold [Bun](https://github.com/oven-sh/bun). In its words:\n\n${readFileSync(file, "utf8").trim().replace(/^## /gm, "### ")}`;
}

if (import.meta.main) {
  const now = readFileSync(FILE, "utf8");
  const [byHand] = now.split(LINE);
  const next = `${byHand!.trimEnd()}\n\n${LINE}\n\n${bun()}\n\n## Libraries\n\nThe web app and the executable hold these. From npm, \`@vigiejs/cli\` holds them too, without Bun. \`@vigiejs/sdk\` holds OpenTelemetry, with its licences beside it in \`build/opentelemetry/LICENSES.md\`. The other packages hold none.\n\n${written(await bundled())}\n`;
  if (!process.argv.includes("--check")) await Bun.write(FILE, next);
  else if (next !== now) {
    console.error("THIRD_PARTY_NOTICES.md is old: the builds hold other libraries, or other versions. Run: bun run build && bun run notices");
    process.exit(1);
  }
  console.log("THIRD_PARTY_NOTICES.md says what the builds hold.");
}
