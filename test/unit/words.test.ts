/** One word per thing, whoever reads it: a person on a screen, in an error, on the command line or in the docs, an agent in its tools, a developer in the SDK. */
import { afterAll, expect, test } from "bun:test";
import { join } from "node:path";
import { z } from "zod";
import { TOOLS } from "../../server/mcp.ts";
import { everything } from "../../server/mcp/tools/more.ts";
import { GONE, GONE_ON_SCREEN, type Kept, ROOT, type Said, said, saidIn, wordsGone } from "./words.ts";

const KEPT: Kept[] = [
  { words: /^Objectives?$/g, in: /^web\/src\/alerts\/rule\.ts/, why: "a kind of alert" },
  // What is on the wire and in the stores keeps its name: apps on V1 send it, and a year of events carries it.
  { words: /\b(?:vigie\.|mirror\.)?tasks?\.[\w.*…]+|^task$|\btask(?=: \{ key)|\/v1\/tasks\//g, in: /./, why: "the fields of a run, its metrics, the name of its step, and the address an app answers at" },
  { words: /\btasks:act\b/g, in: /./, why: "the name of a right, held by roles and tokens" },
  { words: /\bprocess\.(?:cpu|memory)\.\w+/g, in: /./, why: "metrics named by OpenTelemetry" },
  { words: /\b(?:Attempts?|Spans|spans|task_attempts)\b/g, in: /^server\/(?:api\/metrics|answers\/ask-sql|alerts)\.ts|reference\/\d+\.data/, why: "tables and columns of the store" },
  { words: /\bVIGIE_\w+|`vigie\.tasks`|\/(?:v1|admin)\/tasks\b|`task`|`attempts`/g, in: /\d\.(?:env|app-env|http|app-access)\.md/, why: "what an app of V1 already answers to, or sets" },
  { words: /\battempt=\d/g, in: /^web\/src\/kit\/page\/pieces/, why: "a field in a line of log, as an app wrote it" },
  // Words that mean something else here.
  { words: /screens\/process[\w-]*\.webp/g, in: /^README|^0/, why: "the name of a picture" },
  { words: /\bprocess\.env\b|`queue\.process`/g, in: /./, why: "Node's own, and Sentry's" },
  { words: /\bprocess(?:es)?\b/gi, in: /^sdk\/|^README|^0[1245]\./, why: "a program that runs" },
  { words: /async process\(/g, in: /^packages\/nestjs\/README/, why: "the method of a processor of BullMQ" },
  { words: /\b(?:masking|sign-in|two-factor) rules\b/g, in: /./, why: "they say what is hidden and who comes in, and watch nothing" },
  { words: /\brules?\b/gi, in: /^04\.self-host\/\d+\.(?:privacy|access|sso)|^server\/lib\/redaction-check/, why: "it says what is hidden, who comes in, what is left out or who may share, and watches nothing" },
  { words: /sentence of a rule|the rule has no name/g, in: /^sdk\/send/, why: "the rule of a validator" },
  { words: /'signal'/g, in: /\d\.frontend/, why: "a value of the kit's consent, which follows the signal of the browser" },
  { words: /`stages`/g, in: /\d\.logs\.md/, why: "a field that apps on V1 send" },
  { words: /TaskRunner\.run \(\S+/g, in: /^server\/seed\.ts/, why: "a stack of the demo's app, which has code of its own" },
  // The words of somebody else.
  { words: /\bspans?\b/gi, in: /^sdk\/|^0|^1|^packages\/web/, why: "what OpenTelemetry calls a step: `vigie.span` makes one, and who sends them knows them by this name" },
  { words: /Spans per service/g, in: /^server\/parity/, why: "compares two stores of OpenTelemetry" },
  { words: /\btasks?\b/g, in: /^server\/triggers\/paste/, why: "what T3 calls the thing its own agent makes" },
  { words: /\battempts?\b/g, in: /^packages\/adonis\/README|\d\.sdk|\d\.python/, why: "the field `attempt` of a run, as it is sent, and the counter of a queue" },
  { words: /\battempt\b/g, in: /^01\.start\/13\.hono\.md$/, why: "the field and local variable in the shop's SQLite worker" },
  // V1 and other tools, quoted so that people find the new word.
  { words: /^(?:objective|rule)$/g, in: /^server\/definitions\/carried/, why: "what a chart or an alert of V1 is said to follow, at the first apply after the upgrade" },
  { words: /.+/g, in: /\d\.(?:upgrade|migrate-definitions|renamed)\.md|^CHANGELOG/, why: "says what V1 called it" },
  { words: /^\| (?:Workflow|Monitor|SLO|Uptime check|Wide event|Attempt).+/g, in: /\d\.glossary/, why: "what other tools call it" },
];
const used = new Set<Kept>();
const refused = (all: readonly Said[], words = GONE) => wordsGone(all, KEPT, used, words);

test("the screens", async () => {
  const all = await saidIn("web/src/**/*.{ts,tsx}");
  expect(all.length).toBeGreaterThan(2000);
  expect(refused(all, [...GONE, ...GONE_ON_SCREEN])).toEqual([]);
});

test("Vigie, its command line and its demo", async () => {
  const all = (await Promise.all(["server/**/*.ts", "cli/**/*.ts", "demo/**/*.ts"].map((files) => saidIn(files, /^server\/builder\/|^server\/mcp\/(?:catalogue\/)?before\.ts|^server\/lib\/job-word\.ts/)))).flat();
  expect(all.length).toBeGreaterThan(1000);
  expect(refused(all)).toEqual([]);
});

test("the tools of an agent", () => {
  const all = [...TOOLS, ...everything()];
  expect(all.length).toBeGreaterThan(40);
  expect(refused(all.flatMap(({ name, about, input }) => [`${name.replace(/[._]/g, " ")}: ${about}`, JSON.stringify(z.toJSONSchema(input, { unrepresentable: "any", io: "input" }))].map((text) => ({ file: `mcp ${name}`, line: 0, text }))))).toEqual([]);
});

test("what the SDK and the packages export", async () => {
  const names = async (file: string) => [...(await Bun.file(join(ROOT, file)).text()).matchAll(/export (?:type )?\{([^}]+)\} from '(?!\.\/src\/before)/g)].flatMap(([, list]) => list!.split(",").map((name) => ({ file, line: 0, text: name.replace("type ", "").trim().replace(/([a-z])([A-Z])/g, "$1 $2") })));
  const sdk = await import("../../sdk/index.ts");
  const ours = [...Object.keys(sdk), ...Object.keys(sdk.vigie)].map((text) => ({ file: "sdk/index.ts", line: 0, text }));
  expect(ours.length).toBeGreaterThan(20);
  expect(refused([...ours, ...(await names("packages/adonis/index.ts")), ...(await names("packages/nestjs/index.ts"))])).toEqual([]);
});

test("what an editor says of them", async () => {
  const all = await Promise.all([saidIn("sdk/*.ts", /v1\.ts/, true), saidIn("packages/{adonis,nestjs}/{src/{tasks,execution,define_config,config,module},stubs/**/*}.ts", undefined, true), saidIn("packages/*/{src,cli}/**/*.ts", /src\/before/)]);
  expect(refused(all.flat())).toEqual([]);
});

test("the documentation", async () => {
  const pages = ["*.md", "packages/*/README.md", "site/content/docs/**/*.md"].flatMap((files) => [...new Bun.Glob(files).scanSync(ROOT)]).filter((page) => !/node_modules|^THIRD/.test(page));
  expect(pages.length).toBeGreaterThan(50);
  const lines = await Promise.all(pages.map(async (page) => (await Bun.file(join(ROOT, page)).text()).split("\n").map((text, i) => ({ file: page.replace("site/content/docs/", ""), line: i + 1, text }))));
  expect(refused(lines.flat())).toEqual([]);
});

test("what is read, and what is code", () => {
  const read = (source: string) => wordsGone(said("a.tsx", source), []).length;
  for (const bad of ["<p>Two problems</p>", "<Field label='task' />", "<b>{`${n} tasks`}</b>", "const a = { header: 'Process' }", "say('The rule is off')", "times(n, 'task')", "const a = 'Its goal is met.'"]) expect([bad, read(bad)]).toEqual([bad, 1]);
  for (const good of ["import a from './process words'", "type A = 'Task'", "if (a === 'Task') b()", "read('task.kind')", "const a = `rule:${id}`", "<Go to='/rules' />", "const a = 'node:internal/process/task_queues 12'", "const a = { 'The rule': 1 }"]) expect([good, read(good)]).toEqual([good, 0]);
});

/** An exception that excuses nothing any more would let the word come back. */
afterAll(() => expect(KEPT.filter((one) => !used.has(one)).map(({ words, why }) => `${words}: ${why}`)).toEqual([]));
