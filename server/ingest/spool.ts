import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { createInterface } from "node:readline";

/**
 * Rows the store could not take, on disk until it can. They are kept in many small files, so sending them again takes
 * little memory, one bad file holds up no other, and a stop at any moment loses nothing: a file is whole or not there,
 * and goes only once it is stored.
 *
 * A name says it all: `0001734567890123-000042-9817.ndjson` is when, in which order, and how many rows. `-sent`
 * after that: the store may have them already, since it did not answer in time. They go again alone and as they were, so
 * that it knows them.
 */
export type SpoolFile = { path: string; rows: number; bytes: number; sent: boolean };
const ROWS = 10_000;
/** Rows of a few hundred KB exist too: a page's whole answer in one event. */
const BYTES = 8 * 1024 * 1024;
/** For Vigie's own files, which grow meanwhile. */
const LEFT_FREE = 2 * 1024 * 1024;
const NAME = /^\d+-\d+-(\d+)(-sent)?\.ndjson$/;

export class Spool {
  readonly #folder: string;
  #files: SpoolFile[] = [];
  #next = 0;
  constructor(
    readonly dataDir: string,
    readonly table: string,
    readonly maxBytes: number,
  ) {
    this.#folder = join(dataDir, "spool", table);
    if (!existsSync(this.#folder)) return;
    for (const name of readdirSync(this.#folder).toSorted()) {
      const path = join(this.#folder, name);
      const [, count, sent] = NAME.exec(name) ?? [];
      const rows = Number(count);
      // Written halfway when the server stopped. What it held was not answered as stored.
      if (Number.isNaN(rows)) rmSync(path, { force: true });
      else this.#files.push({ path, rows, bytes: statSync(path).size, sent: sent !== undefined });
    }
  }

  get rows() {
    return this.#files.reduce((sum, { rows }) => sum + rows, 0);
  }
  get bytes() {
    return this.#files.reduce((sum, { bytes }) => sum + bytes, 0);
  }
  /** When the oldest of them came here, in ms. null: nothing waits. */
  get since() {
    const [first] = this.#files;
    return first ? Number(basename(first.path).split("-")[0]) : null;
  }
  /** Whether so many bytes more would find a place, beside `others` that are on their way to the same disk. */
  hasPlace(bytes: number, others: number) {
    if (this.bytes + bytes > this.maxBytes) return false;
    try {
      const { bavail, bsize } = statfsSync(this.dataDir);
      return bavail * bsize > bytes + others + LEFT_FREE;
    } catch {
      return true;
    }
  }
  /** Returns how many rows found no place: the last ones. */
  keep(lines: readonly string[], sent = false): number {
    let kept = 0;
    for (const part of parts(lines)) {
      const body = Buffer.from(part.join("\n"));
      if (this.bytes + body.length > this.maxBytes) return lines.length - kept;
      try {
        this.#write(body, part.length, sent);
      } catch (error) {
        console.error(`Could not write ${lines.length - kept} rows of ${this.table} to disk: ${String(error)}`);
        return lines.length - kept;
      }
      kept += part.length;
    }
    return 0;
  }

  #write(body: Buffer, rows: number, sent: boolean) {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const path = join(this.#folder, `${String(Date.now()).padStart(16, "0")}-${String(this.#next++).padStart(6, "0")}-${rows}${sent ? "-sent" : ""}.ndjson`);
    try {
      writeFileSync(`${path}.part`, body, { flush: true });
      renameSync(`${path}.part`, path);
    } catch (error) {
      rmSync(`${path}.part`, { force: true });
      throw error;
    }
    this.#files.push({ path, rows, bytes: body.length, sent });
  }

  /** The oldest files that fit in one batch. A store that is away for a day leaves one small file for each second. */
  next(after?: SpoolFile): { files: SpoolFile[]; lines: string[] } | null {
    const files: SpoolFile[] = [];
    let rows = 0;
    let bytes = 0;
    const lines: string[] = [];
    for (const file of this.#files.slice(after ? this.#files.indexOf(after) + 1 : 0)) {
      rows += file.rows;
      bytes += file.bytes;
      if (files.length && (rows > ROWS || bytes > BYTES || file.sent || files[0]!.sent)) break;
      const held = this.#read(file);
      if (!held) continue;
      files.push(file);
      lines.push(...held);
    }
    return files.length ? { files, lines } : null;
  }

  /** One that cannot be read holds up no other. It stays on disk, for the next start. */
  #read(file: SpoolFile) {
    try {
      return readFileSync(file.path, "utf8").split("\n");
    } catch (error) {
      console.error(`Could not read ${file.path}, left aside: ${String(error)}`);
      this.#files = this.#files.filter((one) => one !== file);
      return null;
    }
  }

  /** These are stored, except what is `left`, which stays. */
  done(files: readonly SpoolFile[], left: readonly { lines: readonly string[]; sent: boolean }[] = []) {
    for (const { lines, sent } of left) for (const part of parts(lines)) this.#write(Buffer.from(part.join("\n")), part.length, sent);
    this.#files = this.#files.filter((one) => !files.includes(one));
    for (const { path } of files) rmSync(path, { force: true });
  }

  /** Files of earlier versions, one large file for each table. */
  async adopt(dataDir: string) {
    for (const name of [`spool-${this.table}.ndjson.replay`, `spool-${this.table}.ndjson`]) {
      const path = join(dataDir, name);
      if (!existsSync(path)) continue;
      let lines: string[] = [];
      let lost = 0;
      for await (const line of createInterface({ input: createReadStream(path) })) {
        if (line) lines.push(line);
        if (lines.length < ROWS) continue;
        lost += this.keep(lines);
        lines = [];
      }
      if (lines.length) lost += this.keep(lines);
      if (lost) return console.error(`The spool is full: ${path} keeps ${lost} rows that found no place.`);
      rmSync(path);
    }
  }
}

/** How many of these lines make one batch. What the store did not answer for is on disk as it was sent, so both are cut the same way. */
export const batchOf = (lines: readonly string[]) => parts(lines).next().value?.length ?? 0;

function* parts(lines: readonly string[]): Generator<string[], undefined> {
  let part: string[] = [];
  let bytes = 0;
  for (const line of lines) {
    if (part.length && (part.length === ROWS || bytes + line.length > BYTES)) {
      yield part;
      part = [];
      bytes = 0;
    }
    part.push(line);
    bytes += line.length;
  }
  if (part.length) yield part;
}
