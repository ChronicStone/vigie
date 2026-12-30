/**
 * Puts what Vigie takes of OpenTelemetry in `build/opentelemetry`, so that an app installs none of it: one file for its SDK, and
 * one for each library that it follows, which is read when the app loads that library.
 *
 * Nothing of what it does is changed, and two things are quicker. Its version is the one that `package.json` pins for `auto-instrumentations-node`, and a newer one
 * comes by changing that number.
 */
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { rolldown, type Plugin, type RolldownOutput } from "rolldown";
import { parseAst } from "rolldown/parseAst";
import { libraryOf, noticeOf, written } from "../../../scripts/notices.ts";

const here = import.meta.dirname;
const out = join(here, "../build/opentelemetry");
const NAME = "@opentelemetry/instrumentation-";
const auto = createRequire(import.meta.url).resolve("@opentelemetry/auto-instrumentations-node");
const from = createRequire(realpathSync(auto));

/** The libraries that OpenTelemetry follows, and the class that follows each, as its own list says. */
const list = readFileSync(join(dirname(auto), "utils.mjs"), "utf8");
const classes = [...list.matchAll(/^import \{ (\w+) \} from "@opentelemetry\/instrumentation-([^"]+)";$/gm)].map(([, made, name]) => ({ made: made!, name: name! }));
if (classes.length < 40) throw new Error(`The list of OpenTelemetry is written in another way: ${classes.length} libraries were read in it.`);

/** The ways to send that Vigie never takes. The SDK names each of them. */
const UNUSED = /^@opentelemetry\/(?:exporter-(?:zipkin|prometheus|trace-otlp-\w+|logs-otlp-http|\w+-otlp-grpc))$/;
const ENTRY = "\0follows:";
/**
 * Each query and each command is counted in two or three metrics, and for each of them its attributes were sorted and written
 * as JSON, to find the ones that it is counted with. They are the same few at each request, so what was made of them is kept.
 */
const HASHES = `
const hashesKnown = new Map();
function hashAttributes(attributes) {
  let all = "";
  for (const key of Object.keys(attributes)) {
    const value = attributes[key];
    if (typeof value === "object" && value !== null) return hashAnew(attributes);
    const text = String(value);
    all += key.length + ":" + key + typeof value + text.length + ":" + text;
  }
  let made = hashesKnown.get(all);
  if (made === undefined) {
    if (hashesKnown.size >= 2000) hashesKnown.clear();
    hashesKnown.set(all, (made = hashAnew(attributes)));
  }
  return made;
}
`;
let hashes = 0;
const sdk = realpathSync(from.resolve("@opentelemetry/sdk-node"));
const inFiles: Plugin = {
  name: "opentelemetry",
  transform(code, id) {
    const own = id.includes("sdk-metrics") ? /(?:export )?function hashAttributes\(/.exec(code)?.[0] : undefined;
    if (!own) return undefined;
    hashes++;
    return code.replace(own, "function hashAnew(") + HASHES.replace("function hashAttributes(", own);
  },
  async resolveId(source, importer) {
    if (source.startsWith(ENTRY) || UNUSED.test(source)) return source.startsWith("\0") ? source : `\0unused:${source}`;
    // Installed beside us, and why is in hook.ts.
    if (/^import-in-the-middle(?:\/|$)/.test(source)) return { id: source, external: true };
    // Beside the list and not beside us: only the list is installed here.
    if (importer?.startsWith(ENTRY)) return from.resolve(source).replace(/\.cjs$/, ".mjs");
    // An install puts the same version in several places, and each would be here once more. The SDK's own is the one for all.
    return source.startsWith("@opentelemetry/") ? this.resolve(source, sdk, { skipSelf: true }) : undefined;
  },
  load(id) {
    if (id.startsWith("\0unused:")) return "const Unused = class {}; export { Unused as OTLPTraceExporter, Unused as OTLPMetricExporter, Unused as OTLPLogExporter, Unused as ZipkinExporter, Unused as PrometheusExporter };";
    const each = classes.find(({ name }) => id === ENTRY + name);
    return each && `export { ${each.made} as Follows } from "${NAME}${each.name}";`;
  },
};

/**
 * One thing is written in another way, and does the same: `one.does = () => …` as `one.does = (0, () => …)`. V8 takes a function
 * that stands right there for the method of a class and keeps it for ever, or nearly: each context of OpenTelemetry has three,
 * and with them the step and the request that it is of stayed in memory until the next full collection.
 */
let moved = 0;
function shortLived(code: string): string {
  const at: [number, string][] = [];
  const look = (node: unknown): void => {
    if (typeof node !== "object" || node === null) return;
    if (Array.isArray(node)) return node.forEach(look);
    const { type, left, right } = node as { type?: string; left?: { type: string }; right?: { type: string; start: number; end: number } };
    if (type === "AssignmentExpression" && left?.type === "MemberExpression" && right && /^(?:Arrow)?FunctionExpression$/.test(right.type)) at.push([right.start, "(0,"], [right.end, ")"]);
    Object.values(node).forEach(look);
  };
  look(parseAst(code, { lang: "js", sourceType: "commonjs" }));
  moved += at.length / 2;
  // From the last one: what is written there moves nothing before it.
  for (const [where, what] of at.sort(([one], [other]) => other - one)) code = code.slice(0, where) + what + code.slice(where);
  return code;
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const make = { platform: "node", plugins: [inFiles], treeshake: { moduleSideEffects: false }, logLevel: "warn" } as const;
// The names of classes and of functions are read while it runs, so they stay.
const small = { compress: true, mangle: false, codegen: { removeWhitespace: true } } as const;
const all = await rolldown({ ...make, input: { base: join(here, "base.ts"), ...Object.fromEntries(classes.map(({ name }) => [name, ENTRY + name])) } });
const libs = await all.write({ dir: out, format: "cjs", minify: small, entryFileNames: "[name].cjs", chunkFileNames: "_[name].cjs" });
const hook = await rolldown({ ...make, input: join(here, "hook.ts"), treeshake: true });
const imports = await hook.write({ file: join(out, "hook.cjs"), format: "cjs", minify: small });

// Once they are made small, which would take it away.
for (const { output } of [libs, imports]) for (const { fileName } of output) writeFileSync(join(out, fileName), shortLived(readFileSync(join(out, fileName), "utf8")));
if (!hashes) throw new Error("The metrics of OpenTelemetry name their attributes in another way: look at HASHES.");
if (moved < 20) throw new Error(`Only ${moved} functions of OpenTelemetry were found where they are assigned: it is written in another way, and each request may be kept long after its answer.`);
console.log(`${moved} functions of OpenTelemetry are kept no longer than what they are of.`);

/** Whoever installs this package gets their code, so their licences come with it. */
const insideOf = ({ output }: RolldownOutput) => output.flatMap((file) => (file.type === "chunk" ? Object.entries(file.modules).flatMap(([id, { renderedLength }]) => (renderedLength ? [id] : [])) : []));
const held = new Set([...insideOf(libs), ...insideOf(imports)].filter((id) => !id.startsWith("\0")).flatMap((id) => libraryOf(id) ?? []));
writeFileSync(join(out, "LICENSES.md"), `# What this folder holds\n\nOpenTelemetry and what it needs, unmodified but for their spaces, where some functions are kept and what is remembered of the names of metrics.\n\n${written([...held].map((folder) => ({ ...noticeOf(folder), where: ["this folder"] })))}\n`);
writeFileSync(join(out, "package.json"), '{ "type": "commonjs" }\n');

/**
 * What is here, each read when it is asked for. The names are written out for a tool that makes one file of an app: it holds
 * what it finds named. `modules`: what each library waits for, as it says itself. None: it follows what is always there.
 */
const load = createRequire(join(out, "base.cjs"));
const libraries = classes.map(({ name }) => {
  const { Follows } = load(`./${name}.cjs`) as { Follows: new (how: object) => { getModuleDefinitions(): { name: string }[] } };
  const modules = [...new Set(new Follows({ enabled: false }).getModuleDefinitions().map((one) => one.name))];
  return `  ${JSON.stringify(name)}: { modules: ${JSON.stringify(modules)}, read: () => require("./${name}.cjs") },\n`;
});
writeFileSync(join(out, "index.cjs"), `exports.base = () => require("./base.cjs");\nexports.libraries = {\n${libraries.join("")}};\n`);
