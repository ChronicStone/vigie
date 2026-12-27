/** What someone reads who types a command for the first time, or types it wrong. */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { COMMANDS, explain, given, isCommand, overview, unheard } from "../../cli/help.ts";

const names = Object.values(COMMANDS).flatMap((commands) => Object.keys(commands)).filter(isCommand);

test("an option that does not exist is answered with the one that was meant", () => {
  expect(() => given("check", ["--urll", "x"])).toThrow("vigie check has no --urll. Did you mean --url?");
  expect(() => given("check", ["--colour"])).toThrow(/^vigie check has no --colour\.\nAll it takes: vigie check --help$/);
  expect(() => given("up", ["--sed"])).toThrow("vigie has no --sed. Did you mean --seed?");
  expect(() => given("check", ["--env"])).toThrow("--env needs a value: --env <name>.");
  expect(() => given("apply", ["--watch=3"])).toThrow("--watch takes no value.");
  expect(() => given("seed", ["--hours", "abc"])).toThrow('--hours takes a number. "abc" is not one.');
  expect(() => given("token", ["--kind", "ingset"])).toThrow('--kind is one of ingest, browser, deploy, api, mcp. "ingset" is none of them.');
});

test("what is typed right is read, with its place or its title", () => {
  const { values, positionals } = given("mark", ["Spring sale", "--kind", "campaign"]);
  expect([{ ...values }, positionals]).toEqual([{ kind: "campaign" }, ["Spring sale"]]);
  expect({ ...given("apply", ["--watch", "--url=http://localhost:5310"]).values }).toEqual({ watch: true, url: "http://localhost:5310" });
});

test("a command that does not exist is answered with the one that was meant", () => {
  expect(unheard("chekc")).toStartWith('There is no "vigie chekc". Did you mean vigie check?');
  expect(unheard("fly-away")).toBe('There is no "vigie fly-away".\nEvery command: vigie --help');
});

test("every command is in the list, explains itself, and is in the docs", () => {
  const list = overview({ version: "2.0.0", homepage: "https://vigie.example" });
  const docs = readFileSync("site/content/docs/05.reference/01.cli.md", "utf8");
  // For whoever works on Vigie, or leaves another tool: its own page tells of it.
  const elsewhere = new Set(["dev", "parity"]);
  for (const name of names) {
    expect(list).toMatch(new RegExp(`^  ${name === "up" ? "vigie" : name} {3,}\\S`, "m"));
    expect(explain(name)).toContain(".");
    if (name !== "up" && !elsewhere.has(name)) expect(docs).toContain(`vigie ${name}`);
  }
});
