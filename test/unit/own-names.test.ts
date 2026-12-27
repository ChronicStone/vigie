import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { factsOf, isOf } from "../../server/answers/event-fields.ts";
import { HOT } from "../../server/api/log-search.ts";
import { ownNames } from "../../server/lib/own-names.ts";

const root = join(import.meta.dir, "../..");

test("a table that is looked up by a name from outside has only its own", () => {
  expect(ownNames({ a: 1 }).constructor).toBeUndefined();
  for (const name of ["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]) expect(HOT[name]).toBeUndefined();
  const event = (fields: Record<string, string>) => ({ id: "1", fields: ownNames(fields), kinds: ownNames<string>() });
  expect(isOf(event({ engine: "a" }), "constructor")).toBeNull();
  expect([...factsOf([event({ constructor: "x" } as never), event({ engine: "a" })]).keys()]).toEqual(["constructor", "engine"]);
});

// Where the fields and the words of apps are read. A plain object there answers `constructor` with a function.
const READ = ["server/ingest/**/*.ts", "server/answers/**/*.ts", "server/api/**/*.ts", "web/src/events/**/*.{ts,tsx}", "web/src/logs/**/*.{ts,tsx}"];
test("no table of names is a plain object where what apps send is read", async () => {
  const plain: string[] = [];
  for (const files of READ) for await (const file of new Glob(files).scan(root)) for (const [line] of (await Bun.file(join(root, file)).text()).matchAll(/^(?:export )?const \w+: (?:Readonly<)?Record<string, .*? = \{/gm)) plain.push(`${file}: ${line}`);
  expect(plain).toEqual([]);
});
