import { mkdirSync, readdirSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { config } from "../config.ts";
import { db } from "./db.ts";

/** Shared copies of a page: what each shows is one file, and a row says who may open it and until when. */
export type Audience = "team" | "anyone";
export type SnapshotRow = { id: string; project_id: string; environment: string; kind: string; title: string; query: string; from_at: number; to_at: number; audience: Audience; shows_people: number; bytes: number; owner: string; created_by: string; created_at: number; expires_at: number };

const folder = join(config.dataDir, "snapshots");
const pathOf = (id: string) => join(folder, `${id}.json.gz`);

/** The file first: a row without one would be a link that opens on nothing. */
export async function saveSnapshot(row: Omit<SnapshotRow, "bytes">, content: string) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const partial = `${pathOf(row.id)}.partial`;
  const packed = Bun.gzipSync(content);
  await Bun.write(partial, packed, { mode: 0o600 });
  await rename(partial, pathOf(row.id));
  const stored: SnapshotRow = { ...row, bytes: packed.byteLength };
  const columns = Object.keys(stored);
  db.query(`INSERT INTO snapshots (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...Object.values(stored));
  return stored;
}

/** Null when the file is gone, such as after a restore that brought back the rows alone. */
export async function readSnapshot(id: string): Promise<string | null> {
  const file = Bun.file(pathOf(id));
  return (await file.exists()) ? new TextDecoder().decode(Bun.gunzipSync(await file.bytes())) : null;
}

export async function dropSnapshot(id: string) {
  db.query("DELETE FROM snapshots WHERE id = ?").run(id);
  await rm(pathOf(id), { force: true });
}

const HOUR = 3_600_000;
/** Those whose end has come, and files no row speaks of. A file that is being written has no row yet, so it gets an hour. */
export async function forgetSnapshots(now = Date.now()) {
  for (const { id } of db.query<{ id: string }, [number]>("SELECT id FROM snapshots WHERE expires_at <= ?").all(now)) await dropSnapshot(id);
  const kept = new Set(db.query<{ id: string }, []>("SELECT id FROM snapshots").all().map(({ id }) => id));
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if ((name.endsWith(".partial") || !kept.has(name.replace(".json.gz", ""))) && Bun.file(path).lastModified < now - HOUR) await rm(path, { force: true });
  }
}
