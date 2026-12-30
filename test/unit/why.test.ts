/** Of an error that Vigie did not make, what is written is its kind, never its words: a driver puts the query and its values there. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { quietly } from "../../sdk/quietly.ts";
import { whyOf, wordsOf } from "../../sdk/why.ts";

class PostgresError extends Error {
  override name = "PostgresError";
  code = "57P01";
  severity = "FATAL";
}
class DrizzleQueryError extends Error {
  constructor(public query: string, public params: unknown[], cause: Error) {
    super(`Failed query: ${query}\nparams: ${params}`, { cause });
  }
}
const SQL = 'select "id" from "customers" where "email" = $1';
const drizzle = () => new DrizzleQueryError(SQL, ["ada@shop.example"], new PostgresError("terminating connection"));
/** As Knex and Lucid write it: the values are in the query. */
const knex = () => Object.assign(new Error(`insert into "customers" ("email") values ('ada@shop.example') - relation "customers" does not exist`), { code: "42P01" });
const mysql = () => Object.assign(new Error("Duplicate entry 'ada@shop.example' for key 'email'"), { code: "ER_DUP_ENTRY", errno: 1062, sql: "INSERT INTO customers …" });
const clean = (text: string) => expect(text).not.toMatch(/ada@|customers|select|insert/i);

test("the class and the code, the one of its cause too, and never a query or a value", () => {
  for (const [error, says] of [[drizzle(), "DrizzleQueryError, 57P01"], [knex(), "Error, 42P01"], [mysql(), "Error, ER_DUP_ENTRY"]] as const) {
    expect(whyOf(error)).toBe(says);
    expect(wordsOf(error)).toBe(says);
    clean(whyOf(error));
  }
  expect(whyOf("ada@shop.example")).toBe("a string was thrown");
  expect(whyOf(undefined)).toBe("undefined was thrown");
  expect(whyOf({ message: "ada@shop.example" })).toStartWith("Error");
});

test("a mistake in code says where it is, and a value of several lines is no place", () => {
  expect(whyOf(new TypeError("ada@shop.example"))).toMatch(/^TypeError at why\.test\.ts:\d+$/);
  const lines = new TypeError("first\n    at secret (ada@shop.example:1:2)");
  clean(whyOf(lines));
  expect(whyOf(lines)).toMatch(/why\.test\.ts:\d+$/);
});

test("an import that finds nothing keeps its words, which are of the code alone", async () => {
  const missing = await import("./no-such-file.ts" as string).catch((error: unknown) => error);
  expect(whyOf(missing)).toContain("no-such-file");
  expect(whyOf(Object.assign(new SyntaxError(`Unexpected token 'a', "ada@shop.example" is not valid JSON`)))).toStartWith("SyntaxError");
});

test("what the app wrote for a person to read stays, unless a query is behind it", () => {
  expect(wordsOf(new Error("This order is paid already."))).toBe("Error: This order is paid already.");
  clean(wordsOf(new Error("It did not work", { cause: drizzle() })));
});

test("the console has the operation, the class and the code", async () => {
  const said: string[] = [];
  const { warn } = console;
  console.warn = (text: string) => void said.push(text);
  try {
    await quietly(async () => Promise.reject(drizzle()), "How the outbox stands could not be read");
    quietly(() => { throw knex(); });
  } finally {
    console.warn = warn;
  }
  expect(said).toEqual(["[vigie] How the outbox stands could not be read, and the app goes on: DrizzleQueryError, 57P01", "[vigie] Something about this app could not be sent, and the app goes on: Error, 42P01"]);
});

test("no console of the SDK takes the words of an error", () => {
  const folders = ["sdk", ...["adonis", "nestjs", "web"].map((name) => `packages/${name}/src`)];
  const files = folders.flatMap((folder) => readdirSync(join(import.meta.dir, "../..", folder), { recursive: true, encoding: "utf8" }).filter((file) => /\.m?ts$/.test(file)).map((file) => join(folder, file)));
  expect(files.length).toBeGreaterThan(100);
  const bad = files.flatMap((file) => readFileSync(join(import.meta.dir, "../..", file), "utf8").split("\n").flatMap((line, at) => (/(?:console\.\w+|\bsay)\(`[^`]*\$\{[^}]*\.message/.test(line) ? [`${file}:${at + 1}`] : [])));
  // The key of a Vigie that is none: the sentence is ours.
  expect(bad).toHaveLength(1);
  expect(bad[0]).toStartWith("sdk/answering.ts");
});
