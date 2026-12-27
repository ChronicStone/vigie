import { type Database } from "bun:sqlite";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { onlyOurs } from "../open.ts";

/** One step of a database's history. A released step never changes: a correction is a new one. */
export type Migration<Context = void> = { name: string; up(db: Database, context: Context): void };

/** Its number is its place in the list, from 1. */
function versionOf(db: Database) {
  const recorded = db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'migration'").get();
  return recorded ? db.query<{ version: number | null }, []>("SELECT max(id) AS version FROM migration").get()!.version ?? 0 : 0;
}

export function isBehind(db: Database, migrations: readonly Migration<never>[]) {
  const version = versionOf(db);
  if (version > migrations.length) throw new Error(`${nameOf(db)} was written by a newer Vigie. Start that version, or put back the copy it made before upgrading.`);
  return version < migrations.length;
}

/** All the missing steps, or none of them. */
export function apply<Context>(db: Database, migrations: readonly Migration<Context>[], context: Context) {
  const run = db.transaction(() => {
    db.exec("CREATE TABLE IF NOT EXISTS migration (id INTEGER PRIMARY KEY, name TEXT NOT NULL, at INTEGER NOT NULL)");
    // Read again inside the lock: a command may be upgrading the same file as the server starts.
    for (const [index, migration] of migrations.entries()) {
      if (index < versionOf(db)) continue;
      migration.up(db, context);
      db.query("INSERT INTO migration (id, name, at) VALUES (?, ?, ?)").run(index + 1, migration.name, Date.now());
    }
  });
  try {
    run.immediate();
  } catch (cause) {
    throw new Error(`${nameOf(db)} could not be upgraded, and its data was left as it was: ${cause instanceof Error ? cause.message : cause}`, { cause });
  }
}

/**
 * Copies the file as it is before an upgrade. Without room for a copy there is no upgrade.
 * Its name says the step it stopped at, 0 for a file from V1, so the next upgrade never replaces the copy of an older one.
 */
export function keepCopy(db: Database) {
  const empty = !db.query("SELECT 1 FROM sqlite_master WHERE type = 'table'").get();
  if (empty || !db.filename || db.filename === ":memory:") return;
  const folder = join(dirname(db.filename), "backups", "before-upgrade");
  const kind = extname(db.filename);
  const copy = join(folder, `${basename(db.filename, kind)}.step-${versionOf(db)}${kind}`);
  const partial = `${copy}.partial`;
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  rmSync(partial, { force: true });
  db.query("VACUUM INTO ?").run(partial);
  onlyOurs(partial);
  // On the disk before the file it is a copy of changes: the power may go at any moment.
  onDisk(partial);
  renameSync(partial, copy);
  onDisk(folder);
  const name = nameOf(db);
  // Not on the output, where `vigie token` prints a secret that scripts read.
  console.warn(`Upgrading ${name}. To go back, stop Vigie, delete ${name}-wal and ${name}-shm, and put ${copy} in its place.`);
}

function onDisk(path: string) {
  const file = openSync(path, "r");
  fsyncSync(file);
  closeSync(file);
}

export function upgrade(db: Database, migrations: readonly Migration[]) {
  if (!isBehind(db, migrations)) return;
  keepCopy(db);
  apply(db, migrations, undefined);
}

const nameOf = (db: Database) => (db.filename ? basename(db.filename) : "The database");
