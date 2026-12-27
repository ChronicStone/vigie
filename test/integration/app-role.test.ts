import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";

/** What somebody who types SQL reaches in the database of the app, with the role of our script and with a careless one. */
const URL_OF_APP = process.env.VIGIE_TEST_APP_DB;
const { config } = await import("../../server/config.ts");
const { readOnly, readTyped } = await import("../../server/lib/appdb.ts");
const { roleReach, roleWarnings, tooMuch } = await import("../../server/lib/app-role.ts");
const { dbRows, dbSql, dbStructure } = await import("../../server/api/database.ts");
const { localAccess } = await import("../../server/access/can.ts");

const name = `role_${process.pid}`;
const before = config.appDatabaseUrl;
const by = { name: "Olu", through: "app", access: localAccess() } as unknown as Parameters<typeof dbSql>[1];
const at = (user?: string) => Object.assign(new URL(URL_OF_APP!), { pathname: `/${name}`, ...(user && { username: user, password: "reads" }) }).href;
/** The pool is Vigie's own and is made once, so the role is chosen before the first read, and what it may do changes after. */
let admin: SQL;
let shop: SQL;
const script = async (hide = "") => {
  const text = await Bun.file(new URL("../../deploy/app-readonly.sql", import.meta.url)).text();
  await shop.unsafe(text.replace(/^\\if[\s\S]*?^\\endif$/m, "").replaceAll(":hide", `'${hide}'`).replaceAll(":password", "'reads'").replaceAll("vigie_ro", `${name}_ro`));
};
const says = (promise: Promise<unknown>) => promise.then((value) => JSON.stringify(value, (_, item) => (typeof item === "bigint" ? String(item) : item)), (error: { text?: string; message: string }) => error.text ?? error.message);
const typing = (sql: string) => says(dbSql({ source: "pg", sql }, by).then(({ rows }) => rows));

beforeAll(async () => {
  if (!URL_OF_APP) return;
  admin = new SQL(URL_OF_APP);
  await admin.unsafe(`CREATE DATABASE ${name}`);
  shop = new SQL({ url: at(), max: 1 });
  await shop.unsafe(`
    CREATE TABLE person (id int PRIMARY KEY, name text, password_hash text, pin text, "backupCodes" text, label text GENERATED ALWAYS AS (name || ':' || password_hash) STORED, settings jsonb);
    CREATE TABLE note (id int PRIMARY KEY, body text);
    CREATE VIEW handy AS SELECT id, password_hash AS token FROM person;
    CREATE FUNCTION wipe() RETURNS int LANGUAGE plpgsql SECURITY DEFINER AS $$ BEGIN DELETE FROM note; RETURN 1; END $$;
    INSERT INTO person (id, name, password_hash, pin, "backupCodes", settings) VALUES (1, 'Ada', 'HIDDEN', 'HIDDEN', 'HIDDEN', '{"theme":"dark","smtp":{"password":"HIDDEN"}}');
    INSERT INTO note VALUES (1, 'first'), (2, 'second');`);
  await script();
  config.appDatabaseUrl = at(`${name}_ro`);
});
afterAll(async () => {
  config.appDatabaseUrl = before;
  if (!URL_OF_APP) return;
  await shop.close();
  await admin.unsafe(`DROP DATABASE ${name} WITH (FORCE)`);
  await admin.unsafe(`DROP ROLE ${name}_ro`);
  await admin.close();
});

test.skipIf(!URL_OF_APP)("the role of the script reads no secret, under any name", async () => {
  expect(tooMuch(await roleReach())).toBeUndefined();
  for (const sql of ["SELECT * FROM person", "SELECT label FROM person", "SELECT pin FROM person", 'SELECT "backupCodes" FROM person', "SELECT row_to_json(p) FROM person p", "SELECT * FROM handy"]) expect(await typing(sql), sql).toContain("permission denied");
  expect(await typing("SELECT id, name FROM person")).toBe('[{"id":1,"name":"Ada"}]');
});

test.skipIf(!URL_OF_APP)("typed SQL is one read, and nothing of it stays", async () => {
  for (const sql of ["COMMIT; BEGIN READ WRITE; SELECT wipe(); COMMIT", "SELECT 1; SELECT 2", "DO $$ BEGIN PERFORM 1; END $$", "/* */ COMMIT", "SELECT wipe()", "WITH gone AS (DELETE FROM note RETURNING *) SELECT * FROM gone"]) expect(await typing(sql), sql).not.toStartWith("[");
  await expect(readOnly("COMMIT; BEGIN READ WRITE; SELECT wipe(); COMMIT")).rejects.toThrow("multiple commands");
  expect(await shop`SELECT count(*)::int AS n FROM note`).toEqual([{ n: 2 }]);

  await readOnly("SELECT set_config('search_path', 'nowhere', false)");
  for (let i = 0; i < 4; i++) expect(await readOnly("SELECT id FROM note WHERE id = 1")).toEqual([{ id: 1 }]);
  await typing("SELECT pg_advisory_lock(4242)");
  for (let i = 0; i < 50 && !(await shop`SELECT pg_try_advisory_lock(4242) AS free`)[0].free; i++) await Bun.sleep(20);
  expect((await shop`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND objid = 4242 AND pid <> pg_backend_pid()`)[0].n).toBe(0);
});

test.skipIf(!URL_OF_APP)("typed SQL takes no more rows than it shows, and many at once wait their turn", async () => {
  expect(await readTyped("SELECT n FROM generate_series(1, 50000000) n", 3)).toHaveLength(3);
  expect(await typing("-- how\nEXPLAIN SELECT * FROM note")).toContain("Seq Scan");
  const many = await Promise.all(Array.from({ length: 30 }, (_, i) => typing(`SELECT ${i} AS i`)));
  expect(many).toEqual(many.map((_, i) => `[{"i":${i}}]`));
});

test.skipIf(!URL_OF_APP)("a table shows what the role may read, and masks a secret inside JSON", async () => {
  expect((await dbStructure({ source: "pg", table: "person" }, by)).columns.map((column) => column.name)).toEqual(["id", "name", "settings"]);
  expect((await dbRows({ source: "pg", table: "person" }, by)).rows).toEqual([{ id: 1, name: "Ada", settings: { theme: "dark", smtp: { password: "[REDACTED]" } } }]);
  for (const column of ["password_hash", "label", "pin"]) expect(await says(dbRows({ source: "pg", table: "person", filters: [{ column, op: "starts", value: "H" }] }, by))).toBe(`Unknown column ${column}.`);

  await shop.unsafe("CREATE TABLE fresh (id int)");
  expect(await says(dbRows({ source: "pg", table: "fresh" }, by))).toContain("run deploy/app-readonly.sql again");
  await script("person.settings, note");
  expect((await dbStructure({ source: "pg", table: "person" }, by)).columns.map((column) => column.name)).toEqual(["id", "name"]);
  expect(await typing("SELECT * FROM note")).toContain("permission denied");
  await script();
});

test.skipIf(!URL_OF_APP)("nobody types SQL with a role that can do more, and the start says so", async () => {
  const role = `${name}_ro`;
  const cases = [
    ["GRANT SELECT ON handy TO PUBLIC", "REVOKE SELECT ON handy FROM PUBLIC", "can read handy.token"],
    [`GRANT INSERT ON note TO ${role}`, `REVOKE INSERT ON note FROM ${role}`, "can write in note"],
    [`GRANT pg_read_all_data TO ${role}`, `REVOKE pg_read_all_data FROM ${role}`, "belongs to pg_read_all_data"],
    [`ALTER ROLE ${role} SUPERUSER`, `ALTER ROLE ${role} NOSUPERUSER`, "is a superuser"],
  ] as const;
  for (const [give, take, why] of cases) {
    await shop.unsafe(give);
    expect(await typing("SELECT 1 AS one"), give).toContain(why);
    expect((await roleWarnings())[0], give).toContain(why);
    await shop.unsafe(take);
    expect(await typing("SELECT 1 AS one"), take).toBe('[{"one":1}]');
  }
  // What runs as its owner may be harmless: it is said, and not refused.
  expect(await roleWarnings()).toEqual([expect.stringContaining("the function wipe")]);
});
