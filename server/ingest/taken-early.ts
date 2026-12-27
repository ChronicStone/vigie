import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Lines, Payload, Refusal, StoreApart } from "./apart.ts";
import { seal, unseal } from "../lib/seal.ts";

type About = { url: string; headers: [string, string][]; peer?: string };
export type Taken = { /** The name of its file, the same whenever it is read. */ of: string; request: Request; peer?: string };
const USE = "taken early";
const NAME = /^\d{16}-\d{6}\.taken$/;
/** Its name says up to which one all are stored. */
const STORED = /^(\d{16}-\d{6})\.stored$/;
/** It goes by itself: the file was taken away, or the server has too many open. */
const PASSES = new Set(["ENOENT", "EMFILE", "ENFILE"]);
const REFUSED = /^\d{16}-\d{6}\.refused$/;
/** So many go to the store at once. What they hold is packed, and is in memory unpacked. */
const TOGETHER = { files: 100, bytes: 1024 * 1024 };

/**
 * What apps sent before Vigie could read it, on disk until it can: it was answered as taken, so a stop or a start that fails
 * must not lose it, nor one that is stopped while it reads them: a file leaves once the store has its rows. One file for each payload, whole or not there. The key it came with is sealed, for whoever copies the folder.
 */
export class TakenEarly {
  readonly #folder: string;
  #next = 0;
  #newest = 0;
  /** Read, and not in the store yet: sent again as it is, and never read again by this start. */
  #waits: { payloads: Payload[]; /** Their files could not be opened. */ closed: Refusal[] } | undefined;
  constructor(dataDir: string, /** Which of the two doors reads it again. */ door: "sent" | "app") {
    this.#folder = join(dataDir, "taken-early", door);
  }

  /** The oldest first, those of a start that did not end well before all others. */
  names(): string[] {
    try {
      return readdirSync(this.#folder).filter((name) => NAME.test(name)).toSorted();
    } catch {
      return [];
    }
  }
  held() {
    const names = this.names();
    return { files: names.length, bytes: names.reduce((sum, name) => sum + (statSync(join(this.#folder, name), { throwIfNoEntry: false })?.size ?? 0), 0) };
  }

  /** Once this is back, it is on the disk. It throws when it is not. */
  keep({ url, headers }: Request, body: ArrayBuffer, peer?: string) {
    const about: About = { url, headers: [...headers], ...(peer !== undefined && { peer }) };
    this.#write(Buffer.concat([Buffer.from(`${seal(USE, JSON.stringify(about))}\n`), Buffer.from(body)]));
  }
  /** A name after all others, also when the clock was set back. */
  #later() {
    this.#newest = Math.max(Date.now(), this.#newest || Number(this.names().at(-1)?.slice(0, 16) ?? 0) + 1);
    return join(this.#folder, `${String(this.#newest).padStart(16, "0")}-${String(this.#next++).padStart(6, "0")}.taken`);
  }
  #write(whole: Buffer) {
    mkdirSync(this.#folder, { recursive: true, mode: 0o700 });
    const path = this.#later();
    try {
      writeFileSync(`${path}.part`, whole, { flush: true, mode: 0o600 });
      renameSync(`${path}.part`, path);
    } catch (error) {
      rmSync(`${path}.part`, { force: true });
      throw error;
    }
  }

  /**
   * Gives each to `read`, which puts its rows in `lines`, then a group of them to `store`, and lets go of their files once it has
   * them. Stopped at any moment, the next start reads the same group again: the same rows in the same order, which the store
   * knows by their token. Nothing here needs room on the disk. False when some wait: the store is away, or the reader has no room
   * for one, which goes behind the others. One that cannot be opened, or that the store refuses for good, is put aside: kept under
   * another name, not read again, and told to `aside`.
   */
  async drain(read: (taken: Taken, lines: Lines) => Promise<boolean>, store: StoreApart, aside: (refusal: Refusal, path: string) => void): Promise<boolean> {
    this.#letGo();
    if (this.#waits && !(await this.#settle(store, aside))) return false;
    let isAll = true;
    for (const group of this.#groups()) {
      const [payloads, closed]: [Payload[], Refusal[]] = [[], []];
      for (const name of group) {
        const lines: Lines = new Map();
        let taken: Taken;
        try {
          taken = this.#open(name);
        } catch (error) {
          if (PASSES.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
          closed.push({ of: name, rows: 1, why: String(error) });
          continue;
        }
        if (!(await read(taken, lines))) {
          renameSync(join(this.#folder, name), this.#later());
          isAll = false;
          continue;
        }
        payloads.push({ of: name, lines });
      }
      this.#waits = { payloads, closed };
      if (!(await this.#settle(store, aside))) return false;
    }
    return isAll;
  }
  #groups(): string[][] {
    const groups: string[][] = [];
    let bytes = 0;
    for (const name of this.names()) {
      const size = statSync(join(this.#folder, name), { throwIfNoEntry: false })?.size ?? 0;
      const last = groups.at(-1);
      if (last && last.length < TOGETHER.files && bytes + size <= TOGETHER.bytes) {
        last.push(name);
        bytes += size;
      } else {
        groups.push([name]);
        bytes = size;
      }
    }
    return groups;
  }
  #open(name: string): Taken {
    const whole = readFileSync(join(this.#folder, name));
    const end = whole.indexOf(10);
    const about = unseal(USE, whole.subarray(0, end).toString());
    if (about === null) throw new Error("The file is spoilt, or the secret of the server is another one since.");
    const { url, headers, peer } = JSON.parse(about) as About;
    return { of: name, request: new Request(url, { method: "POST", headers, body: new Uint8Array(whole.subarray(end + 1)) }), peer };
  }
  async #settle(store: StoreApart, aside: (refusal: Refusal, path: string) => void): Promise<boolean> {
    const { payloads, closed } = this.#waits!;
    const refused = await store(payloads);
    if (!refused) return false;
    for (const one of [...closed, ...refused]) {
      const [path, kept] = [join(this.#folder, one.of), join(this.#folder, one.of.replace(/taken$/, "refused"))];
      if (existsSync(path)) renameSync(path, kept);
      aside(one, kept);
    }
    const names = payloads.map(({ of }) => of).filter((name) => !refused.some(({ of }) => of === name));
    // One rename for all of them: half a group read again would be another sending.
    if (names.length) renameSync(join(this.#folder, names[0]!), join(this.#folder, names.at(-1)!.replace(/taken$/, "stored")));
    this.#waits = undefined;
    this.#letGo();
    return true;
  }
  /** Every file up to one that says so is in the store. */
  #letGo() {
    let all: string[];
    try {
      all = readdirSync(this.#folder);
    } catch {
      return;
    }
    for (const mark of all.filter((name) => STORED.test(name))) {
      const until = mark.replace(/stored$/, "taken");
      for (const name of all) if (NAME.test(name) && name <= until) rmSync(join(this.#folder, name), { force: true });
      rmSync(join(this.#folder, mark), { force: true });
    }
  }
}

/** What was put aside is what an app sent, as it sent it, so it does not stay for ever: `most` ms after that it goes. */
export function forgetAside(dataDir: string, most: number, now = Date.now()) {
  for (const door of ["sent", "app"] as const) {
    const folder = join(dataDir, "taken-early", door);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder).filter((name) => REFUSED.test(name))) {
      const of = statSync(join(folder, name), { throwIfNoEntry: false });
      // The new name is the last thing that was done to it.
      if (of && now - of.ctimeMs > most) rmSync(join(folder, name), { recursive: true, force: true });
    }
  }
}
