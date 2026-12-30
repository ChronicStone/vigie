/** For whoever writes an adapter: ten cases that each one has to say right, played through the library that it follows. */
import { type Adapter } from "./host.ts";
import { hear, type BegunSeen, type QueuedSeen, type Recorder, recorder, recordWith, type RunSeen } from "./recorder.ts";
import { within } from "./runtime.ts";

type Awaitable<T> = T | Promise<T>;
/** Plays one case with the library itself, and ends once the library is done with it. "cannot": the library has no such thing. */
export type Case<T = unknown> = (() => Awaitable<T>) | "cannot";
export type Fact = "wait" | "last" | "attempt" | "id";
export type Fixtures = {
  /** Somebody asks for one job, and it is done. */
  done: Case;
  /** The first try of one job fails, and the second is done. */
  failedThenDone: Case;
  /** Its last try fails. */
  failedForGood: Case;
  /** The job says that it has nothing to do. */
  refused: Case;
  /** The job says that it is to be done later. */
  putOff: Case;
  /** Nobody asks for it: a clock, a script. */
  noCause: Case;
  /** As `done`. It is played twice at once, for two customers. */
  twoAtOnce: Case;
  /** As `done`, while all that Vigie does fails. Gives how many times the work ran. */
  vigieThrows: Case<number>;
  /** One begins, and the library is stopped in the middle of it. */
  stopped: Case;
  /** One of which the library knows less. Gives what it does not know. */
  unknown: Case<readonly Fact[]>;
};
export type Checked = { case: keyof Fixtures; is: "right" | "cannot" };

type Heard = { runs: RunSeen[]; begun: BegunSeen[]; queued: QueuedSeen[] };
const ASKED = { trace: "a5".repeat(16), user: "check-1" };
const OTHER = { trace: "b6".repeat(16), user: "check-2" };
const [asked, other] = [ASKED, OTHER].map((who) => <T>(play: () => T) => within({ trace: who.trace, span: who.trace.slice(16), user: who.user, context: {} }, play));
const list = (all: readonly unknown[]) => all.map(String).join(", ") || "nothing";

/** Throws with all that is wrong, in sentences. Gives what was played. */
export async function checkAdapter({ name }: Adapter, fixtures: Fixtures): Promise<Checked[]> {
  const wrong: string[] = [];
  const checked: Checked[] = [];
  async function play<K extends keyof Fixtures>(which: K, how: (heard: Heard, gave: unknown, says: (what: string) => void) => void, around: (play: () => unknown) => unknown = asked!) {
    const fixture = fixtures[which];
    if (fixture === "cannot") return void checked.push({ case: which, is: "cannot" });
    const heard: Heard = { runs: [], begun: [], queued: [] };
    const stop = hear((seen) => {
      if ("run" in seen && seen.run.adapter === name) heard.runs.push(seen.run);
      if ("begun" in seen && seen.begun.adapter === name) heard.begun.push(seen.begun);
      if ("queued" in seen && seen.queued.adapter === name) heard.queued.push(seen.queued);
    });
    const before = wrong.length;
    const says = (what: string) => void wrong.push(`${which}: ${what}`);
    try {
      const gave = await around(fixture);
      how(heard, gave, says);
      const tries = heard.runs.filter(({ id }) => id).map(({ id, attempt }) => `${id} ${attempt}`);
      if (new Set(tries).size < tries.length) says("one try ended more than once.");
    } catch (error) {
      says(`it threw: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      stop();
    }
    if (wrong.length === before) checked.push({ case: which, is: "right" });
  }
  const ends = (...wanted: RunSeen["outcome"][]) => ({ runs }: Heard, _: unknown, says: (what: string) => void) => {
    const outcomes = runs.map(({ outcome }) => outcome);
    if (outcomes.join() !== wanted.join()) says(`its runs should end as ${list(wanted)}, and they ended as ${list(outcomes)}.`);
  };
  const hasCause = ({ runs, queued }: Heard, says: (what: string) => void) => {
    for (const { cause } of runs) if (cause !== ASKED.trace) says("who asked for it is not known. Does what carrier() gives go with the job, and come back as `from`?");
    for (const { id } of queued) if (runs.every((run) => run.id !== id)) says(`it entered the queue as ${id}, and no run has that id.`);
  };

  await play("done", (heard, gave, says) => (ends("done")(heard, gave, says), hasCause(heard, says)));
  await play("failedThenDone", (heard, gave, says) => {
    ends("failed", "done")(heard, gave, says);
    const [first, second] = heard.runs;
    if (first?.last) says("its first try is said to be the last, and there was one more.");
    if (first?.id !== second?.id) says("its tries have two ids, so nobody can tell that they are of one job.");
    if (first?.attempt !== undefined && second?.attempt !== first.attempt + 1) says(`after try ${first.attempt} comes ${second?.attempt}.`);
  });
  await play("failedForGood", (heard, _, says) => {
    const final = heard.runs.at(-1);
    if (final?.outcome !== "failed") says(`its last run should fail, and it ended as ${final?.outcome ?? "nothing"}.`);
    else if (final.last === false) says("its last try is said to have another one after it.");
  });
  await play("refused", ends("skipped"));
  await play("putOff", ends("later"));
  await play("noCause", (heard, gave, says) => {
    ends("done")(heard, gave, says);
    if (heard.runs.some(({ cause }) => cause)) says("nobody asked for it, and it says that somebody did.");
  }, (work) => work());
  await play("twoAtOnce", (heard, gave, says) => {
    ends("done", "done")(heard, gave, says);
    for (const { cause, event } of heard.runs) {
      const { id } = (event.user ?? {}) as { id?: string };
      const who = [ASKED, OTHER].find(({ trace }) => trace === cause);
      if (!who) says("who asked for it is not known.");
      // A library may keep the trace alone. The customer of another is what must never be there.
      else if (id !== undefined && id !== who.user) says(`one customer has the run of another: ${who.user} asked, and it is said of ${id}.`);
    }
    if (heard.runs[0]?.cause && heard.runs[0].cause === heard.runs[1]?.cause) says("both runs are said to be asked by one.");
  }, (work) => Promise.all([asked!(work), other!(work)]));
  const usual = recorder();
  const broken = () => { throw new Error("Vigie is broken, for this check"); };
  await play("vigieThrows", (_, ran, says) => void (ran !== 1 && says(`its work should run once whatever Vigie does, and it ran ${String(ran)} times.`)), (work) => asked!(async () => {
    recordWith({ open: broken, current: () => undefined, within: broken } satisfies Recorder);
    try {
      return await work();
    } finally {
      recordWith(usual);
    }
  }));
  await play("stopped", ({ runs, begun }, _, says) => {
    if (!begun.length) says("that it began was not said, so nobody knows what the library had in its hands. It is said with an id, once `within` is called.");
    if (runs.some(({ outcome }) => outcome === "done")) says("it is said to be done, and it was stopped.");
  });
  await play("unknown", ({ runs }, gave, says) => {
    const run = runs.at(-1);
    if (!run) return says("it has no run.");
    const said: Record<Fact, unknown> = { wait: run.waitMs, last: run.last, attempt: run.attempt, id: run.id };
    for (const fact of (gave ?? []) as Fact[]) if (said[fact] !== undefined) says(`the library does not know its ${fact}, and it is said to be ${String(said[fact])}.`);
  });
  if (wrong.length) throw new Error(`${name} does not say these right:\n${wrong.map((each) => `- ${each}`).join("\n")}`);
  return checked;
}
