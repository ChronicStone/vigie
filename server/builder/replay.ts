import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { describe } from "./collect.ts";
import { type Fields, type KindOf } from "./field.ts";
import { type Data, type Duration, type Groups, type Labels, type Listing, type One, type Problem, type Value } from "../../sdk/json/index.ts";
import { type MonitorDefinition } from "./monitor.ts";
import { type DataOf, type Question } from "./query.ts";
import { type AsSent, type Signal } from "./signal.ts";

/** Definitions, tried on events that a test writes. The engine that answers is the one of `vigie`, so a test says what production will. */

/** What one event says, by the names your signal gives. What you leave out has the value the signal asks for, or is not sent. */
type Values<S extends Signal> = S extends Signal<infer F extends Fields>
  ? { readonly [K in keyof F]?: KindOf<F[K]> extends "duration" ? number | Duration | null : AsSent<F[K]> } & { /** Events with the same one belong to one request or one run. */ readonly trace?: string }
  : never;
export type Happened = { readonly time: Duration; readonly signal: Signal; readonly values: object };

/** One event: this long ago, this signal, with these values. */
export const ago = <S extends Signal>(time: Duration, signal: S, values: Values<S> = {} as Values<S>): Happened => ({ time, signal, values });

/** A number, or null when there is nothing to measure. Groups and rows come as a list. */
type Read<D extends Data> = D extends One ? Value : D extends Groups<infer L> ? (L & { value: Value })[] : D extends Listing<infer Row> ? Row[] : D;
export type Verdict = Readonly<Record<string, string | number | null>> & { is: "firing" | "fine" | "unmeasured"; value: Value };

export interface Replay {
  /** What a question says of these events, whenever they happened. */
  read<Q extends Question>(question: Q): Promise<Read<DataOf<Q>>>;
  /** What a monitor says of them now, group by group. */
  watch(monitor: MonitorDefinition): Promise<Verdict[]>;
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
}

/** Runs your definitions on events of your own: `await using shop = await replay([ago("2h", paid, { order: 1 })])`. */
export async function replay(events: readonly Happened[]): Promise<Replay> {
  const [place, now] = [`replay-${crypto.randomUUID()}`, Date.now()];
  const told = <T>(does: string, body: object) => engine().ask<T>({ does, place, now, ...body });
  await told("write", { events: events.map(({ time, signal, values }) => ({ time, values, ...describe(signal.count()) })) });
  const close = () => told<void>("forget", {});
  return {
    read: async (question) => {
      const data = await told<Data | null>("read", describe(question));
      return plain(data, question) as never;
    },
    watch: async ({ watch, when }) => (await told<{ by: Labels; value: Value; is: Verdict["is"] }[]>("watch", { ...describe(watch), when })).map(({ by, ...verdict }) => ({ ...by, ...verdict }) as Verdict),
    close,
    [Symbol.asyncDispose]: close,
  };
}

function plain(data: Data | null, question: Question) {
  if (!data) {
    const { query } = describe(question);
    return "measure" in query && !query.by && !query.over ? null : [];
  }
  if (data.shape === "one") return data.value;
  if (data.shape === "groups") return data.groups.map(({ by, value }) => ({ ...by, value }));
  return data.shape === "rows" ? data.rows : data;
}

// ── The engine: `vigie replay`, one for each process of your tests ───────────────────────────────────────────────────

type Said = { id: number; value?: unknown; problem?: Problem };
class Engine {
  #waits = new Map<number, { resolve: (value: never) => void; reject: (error: Error) => void }>();
  #last = 0;
  #child: ChildProcess;
  #wrote = "";

  constructor() {
    this.#child = spawn("vigie", ["replay"], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PATH: [...bins(), process.env.PATH].join(delimiter) }, shell: process.platform === "win32" });
    createInterface({ input: this.#child.stdout! }).on("line", (line) => {
      const { id, value, problem } = JSON.parse(line) as Said;
      const wait = this.#waits.get(id);
      this.#waits.delete(id);
      this.#hold();
      if (problem) wait?.reject(new Error([problem.at, [problem.says, problem.fix].filter(Boolean).join(" ")].filter(Boolean).join(": ")));
      else wait?.resolve(value as never);
    });
    this.#child.stderr!.on("data", (text) => (this.#wrote = `${this.#wrote}${text}`.slice(-4_000)));
    this.#child.stdin!.on("error", () => {});
    this.#child.on("error", (error: NodeJS.ErrnoException) => this.#end(error.code === "ENOENT" ? "replay() runs `vigie`, which is not here. Add it to this project: npm install -D @vigiejs/cli" : error.message));
    this.#child.on("exit", (code) => this.#end(this.#wrote.trim() || `vigie replay stopped with the code ${code}.`));
    this.#hold();
  }

  ask<T>(body: object): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = ++this.#last;
      this.#waits.set(id, { resolve, reject });
      this.#hold();
      this.#child.stdin!.write(`${JSON.stringify({ id, ...body })}\n`);
    });
  }

  /** The process of the tests ends when they do: it only waits for an answer. */
  #hold() {
    const holds = this.#waits.size ? "ref" : "unref";
    for (const each of [this.#child, this.#child.stdin, this.#child.stdout, this.#child.stderr] as { ref?(): void; unref?(): void }[]) each[holds]?.();
  }

  #end(why: string) {
    if (running === this) running = undefined;
    for (const { reject } of this.#waits.values()) reject(new Error(why));
    this.#waits.clear();
  }
}
let running: Engine | undefined;
const engine = () => (running ??= new Engine());

/** Where a package manager puts the commands of a project, from here up. */
function bins(from = process.cwd()): string[] {
  const up = dirname(from);
  const here = join(from, "node_modules", ".bin");
  return [...(existsSync(here) ? [here] : []), ...(up === from ? [] : bins(up))];
}
