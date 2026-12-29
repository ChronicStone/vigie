import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ceilings, countAll, HABITS, pages, plainNames } from "./kit-only.ts";

const [now, most] = [countAll(), ceilings()];
for (const { id, says, use } of HABITS) {
  test(`no new page has ${says}`, () => {
    const more = Object.entries(now[id]!).filter(([file, n]) => n > (most[id]?.[file] ?? 0)).map(([file, n]) => `web/src/${file} has ${n}, ${most[id]?.[file] ?? 0} allowed. Take ${use}`);
    expect(more).toEqual([]);
  });
}
test("what went down stays down: bun run kit:count", () => {
  const left = HABITS.flatMap(({ id, says }) => Object.entries(most[id] ?? {}).filter(([file, n]) => n > (now[id]![file] ?? 0)).map(([file, n]) => `web/src/${file}: ${now[id]![file] ?? 0} instead of ${n}, ${says}`));
  expect(left).toEqual([]);
});

test("every name of code goes through <Read>, <Ident> or <Recorded>", () => {
  expect(pages().flatMap(([file, code]) => plainNames(code).map((said) => `web/src/${file}: ${said}`))).toEqual([]);
});
test("a plain name is seen, a read one is not", () => {
  for (const code of ["<span>{one.route}</span>", '<b className={css.name} style={{ left: at(1) }}>{host}</b>', "<small>{original.job!}</small>", "<h2>POST /v1/orders/:id</h2>", '<span>{"receipts.render"}</span>', "<code>select from cart_line</code>", "<i>api.paynest.example</i>", "<td>{shortRelease(one.version)}</td>"]) expect(plainNames(code)).toHaveLength(1);
  for (const code of ["<span><Read>{one.route}</Read></span>", "<Ident>{host}</Ident>", "<span>{one.name}</span>", "<b>Slow routes</b>", "<b>On / off</b>", '<span title={one.route}>{count(3)}</span>']) expect(plainNames(code)).toEqual([]);
});

/** Each <Answer of=…> of a page, up to the end of its tag, and what follows it. */
function answersOf(code: string) {
  return [...code.matchAll(/<Answer\b(?=[^>]*\bof=)/g)].map(({ index }) => {
    let [at, deep] = [index, 0];
    for (; at < code.length; at++) {
      if (code[at] === "{") deep++;
      else if (code[at] === "}") deep--;
      else if (code[at] === ">" && deep === 0) break;
    }
    return { tag: code.slice(index, at + 1), inside: code.slice(at + 1).trimStart() };
  });
}
test("every answer of a page has a wait of its own, and none falls back on a grey shape", () => {
  const all = pages().flatMap(([file, code]) => answersOf(code).map((one) => ({ file, ...one })));
  expect(all.length).toBeGreaterThan(40);
  // One that only says what went wrong waits for nothing.
  expect(all.filter(({ tag, inside }) => !/\bwaiting=/.test(tag) && !inside.startsWith("{() => null}")).map(({ file, tag }) => `web/src/${file}: ${tag.slice(0, 80)}`)).toEqual([]);
});

/** A release in a label or a sentence is in seven letters when it is a commit. What is copied has the whole of it, a key is never read, and a dashboard has versions of its own. */
const BARE_RELEASE = /label: (?:\w+[!?]?\.)*(?:version|release)\b|\$\{(?:\w+[!?]?\.)*(?:version|release)!?\}/;
const WHOLE = [/^boards\/versions\.tsx/, /said\(`at \$\{version\}`/, /`Release: \$\{trace\.version\}`/];
test("no page writes a whole commit where a release is read", () => {
  const bare = pages().flatMap(([file, code]) => code.split("\n").filter((line) => BARE_RELEASE.test(line) && !WHOLE.some((one) => one.test(`${file} ${line}`) || one.test(line))).map((line) => `web/src/${file}: ${line.trim().slice(0, 160)}`));
  expect(bare).toEqual([]);
});

test("DESIGN.md names pieces, tokens and checks that are there", () => {
  const root = join(import.meta.dir, "../..");
  const rows = readFileSync(join(root, "web/DESIGN.md"), "utf8").split("\n").filter((line) => line.startsWith("| ")).map((line) => line.split(" | "));
  const words = (cell: string) => [...cell.matchAll(/`([^`]+)`/g)].map(([, said]) => said!);
  const app = readdirSync(join(root, "web/src"), { recursive: true, encoding: "utf8" }).filter((file) => /\.(css|tsx?)$/.test(file)).map((file) => readFileSync(join(root, "web/src", file), "utf8")).join("\n");
  const checks = new Set(["unit", "e2e", "integration"].flatMap((kind) => readdirSync(join(root, "test", kind))).map((file) => file.replace(/\.(test|e2e)\.ts$/, "")));
  const rules = rows.filter(({ length }) => length === 4);
  expect(rules.length).toBeGreaterThan(50);
  const pieces = rules.flatMap(([, , piece]) => words(piece!)).flatMap((said) => said.match(/^(?:--k-[\w-]+|[A-Z]\w+|use[A-Z]\w+)/)?.[0] ?? []);
  expect(pieces.filter((name) => !new RegExp(name.startsWith("--") ? `${name}:` : `(?:function|const|interface) ${name}\\b|as ${name}\\b`).test(app))).toEqual([]);
  const named = rules.flatMap(([, , , check]) => words(check!)).filter((said) => !said.startsWith("/"));
  expect(named.map((said) => said.replace(/\.(test|e2e)$/, "")).filter((said) => !checks.has(said))).toEqual([]);
});

/** What makes the first one: "New heartbeat". */
const makes = (code: string) => [...code.matchAll(/<(Button|ButtonLink)\b(?:[^<>]|=>|<Go\b[^<>]*\/>)*>((?:New|Add|Connect|Create|Invite) [^<{]+)</g)].map(({ 2: said }) => said!);
/** Behind what is said of nothing the page is a picture: a button in it cannot be pressed. */
function outOfReach(code: string) {
  if (!/<Empty\b[^>]*\bbehind=|<Nothing\b[^>]*\bwaiting=/.test(code)) return [];
  // Kept under a name to be in both places, or written in the action itself.
  const isReached = (said: string) => { const name = new RegExp(`const (\\w+) = <(?:Button|ButtonLink)\\b[^\\n]*>${said}<`).exec(code)?.[1]; return new RegExp(`action=\\{[^\\n]*(?:>${said}<${name ? `|\\b${name}\\b` : ""})`).test(code); };
  return makes(code).filter((said) => !isReached(said));
}
test("the button that makes the first one is not left in the still page behind what is said", () => {
  expect(pages().flatMap(([file, code]) => outOfReach(code).map((said) => `web/src/${file}: "${said}" cannot be pressed where there is none. Give it as the action of <Empty>`))).toEqual([]);
  const page = 'const page = () => <Bar end={<Button onClick={() => show("new")}>New heartbeat</Button>} />;\n';
  expect(outOfReach(`${page}<Empty kind="clock" behind={page()}>Nothing yet</Empty>`)).toEqual(["New heartbeat"]);
  expect(outOfReach(`${page}<Empty behind={page()} action={<Button onClick={() => show("new")}>New heartbeat</Button>}>Nothing yet</Empty>`)).toEqual([]);
  expect(outOfReach('const add = <Button onClick={() => show("new")}>New heartbeat</Button>;\n<Empty behind={page()} action={add}>Nothing yet</Empty>')).toEqual([]);
});

test("a file of the browser takes only types from @server: a value of it is empty there, and no page opens", () => {
  const files = readdirSync("web/src", { recursive: true, encoding: "utf8" }).filter((file) => /\.tsx?$/.test(file) && !file.startsWith("fns/"));
  const taken = files.flatMap((file) => [...readFileSync(join("web/src", file), "utf8").matchAll(/^(?:import|export)\b(?! type\b)[^;]*? from "(@server\/[^"]+)"/gm)].map(([, from]) => `web/src/${file}: ${from}. Take it by its path, ../../../server/…`));
  expect(files.length).toBeGreaterThan(300);
  expect(taken).toEqual([]);
});
