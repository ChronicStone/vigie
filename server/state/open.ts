import { Database } from "bun:sqlite";
import { chmodSync } from "node:fs";

/** For whoever runs Vigie alone. A disk that knows no such thing, or a file of someone else, is no reason to stop. */
export function onlyOurs(path: string) {
  try {
    chmodSync(path, 0o600);
  } catch {}
}

export function openDatabase(path: string) {
  const db = new Database(path, { create: true });
  // It holds the addresses and keys of channels. The files SQLite keeps beside it get the same mode.
  if (path !== ":memory:") onlyOurs(path);
  // The wait comes first: turning on the write-ahead log needs the lock another process may hold.
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA cache_size = -8000;");
  return db;
}
