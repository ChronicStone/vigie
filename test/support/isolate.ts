/**
 * Loaded before every test file (bunfig.toml). A test never opens the Vigie state of the person running it, in ~/.vigie or
 * in ClickHouse: it has a data folder, a database, a home and a temporary directory of its own. With `--isolate` or `--parallel` each file has its own, so no file
 * finds what another left. A program started without a data folder falls back on that home, and then the run fails.
 */
import { afterAll } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

// What a test makes in the temporary directory is in its own, and so is what its servers and its browser make: it goes with it.
const base = (process.env.VIGIE_TEST_TMPDIR ??= tmpdir());
const isGone = (pid: number) => { try { process.kill(pid, 0); return false; } catch (error) { return (error as { code?: string }).code === "ESRCH"; } };
// A run that was killed took nothing away.
for (const name of readdirSync(base)) if (isGone(Number(/^vigie-test-(\d+)-/.exec(name)?.[1] ?? process.pid))) rmSync(join(base, name), { recursive: true, force: true });
const dir = mkdtempSync(join(base, `vigie-test-${process.pid}-`));
const home = join(dir, "home");
mkdirSync(home);
process.env.TMPDIR = dir;
const real = homedir();
process.env.DOCKER_CONFIG ??= join(real, ".docker");
process.env.HOME = home;
// The end-to-end runs share theirs with the server they look at, which VIGIE_URL names.
const given = process.env.VIGIE_URL && process.env.VIGIE_DATA_DIR;
if (!given || resolve(given) === join(real, ".vigie")) process.env.VIGIE_DATA_DIR = join(dir, "data");
// Every kind of definition a folder of the server can hold, also those that apps now write in their own code.
process.env.VIGIE_DEFINITIONS ??= join(import.meta.dir, "../fixtures/definitions");
const database = `vigie_test_${process.pid}_${crypto.randomUUID().slice(0, 8)}`;
process.env.CLICKHOUSE_DATABASE ??= database;
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
/** Kept from the start: a test may put its own in its place, and this comes after it. */
const send = fetch;
afterAll(async () => {
  const { CLICKHOUSE_URL, CLICKHOUSE_USER, CLICKHOUSE_PASSWORD } = process.env;
  if (CLICKHOUSE_URL) await send(`${CLICKHOUSE_URL}/`, { method: "POST", body: `DROP DATABASE IF EXISTS ${database} SYNC`, headers: { "x-clickhouse-user": CLICKHOUSE_USER ?? "default", "x-clickhouse-key": CLICKHOUSE_PASSWORD ?? "" } }).catch(() => {});
  const leaked = existsSync(join(home, ".vigie"));
  // Here and not only at the exit: with --isolate one process runs every file, and each one left its folder behind.
  rmSync(dir, { recursive: true, force: true });
  if (leaked) throw new Error("Something opened the default data folder, ~/.vigie: give every program a test starts its own VIGIE_DATA_DIR.");
});
