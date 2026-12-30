import { type Begun, connect, type Told, VERSION } from "./runtime.ts";
import { type Said, type Values, wire } from "./events.ts";
import { type CallSeen, forTests, hear, type LineSeen, type RequestSeen, type RunSeen } from "./recorder.ts";

export type Test = Disposable & {
  /** What was said with this one, in order, as it was given. A field that the event does not declare, or refuses, never leaves: it is not here either. */
  of<F>(what: Said<F>): Values<F>[];
  /** What an adapter followed, or a `vigie.run`: one for each try, once it is over, in that order. `event` is all of it, with its secrets masked. */
  readonly runs: RunSeen[];
  /** What was asked of a provider: by `vigie.call`, or by a client that is followed. */
  readonly calls: CallSeen[];
  readonly requests: RequestSeen[];
  /** What is sent and is none of these: an event of your own, a job that was lost, a queue that is down or back, and each line that a logger of your app writes. */
  readonly lines: LineSeen[];
  clear(): void;
};
const OPEN = Symbol.for("vigie@1.test");
const held = globalThis as { [OPEN]?: string };

/**
 * Listens instead of sending: `using` it, or dispose of it. One at a time in a process: with two, one would have what
 * happened in the other.
 *
 *     using telemetry = vigie.test();
 *     await pay(order);
 *     expect(telemetry.of(checkout.paid)).toEqual([{ order: "7781", total: 42.5 }]);
 */
export function test(): Test {
  if (held[OPEN]) throw new Error(`[vigie] Another vigie.test() is open in this process, made ${held[OPEN]}. Write \`using telemetry = vigie.test()\`, so that each one ends with its test, and run those that need one after the other.`);
  const [runs, calls, requests, lines]: [RunSeen[], CallSeen[], RequestSeen[], LineSeen[]] = [[], [], [], []];
  const said: (() => LineSeen | undefined)[] = [];
  const { hearLines, leaveNow } = forTests();
  const all: { told: Told; raw: object }[] = [];
  const keep = (told: Told, _: unknown, raw: object) => void all.push({ told, raw });
  const nothing: Begun = { within: (work) => work(), step: (_, work) => work(), end() {} };
  const stop = connect({ version: VERSION, side: "server", url: undefined, emit: keep, measure: keep, begin: (told, raw) => (keep(told, 0, raw), nothing) }, true);
  held[OPEN] = new Error().stack?.split("\n")[2]?.trim() || "elsewhere";
  const deaf = hear((seen) => {
    if ("run" in seen) runs.push(seen.run);
    else if ("call" in seen) calls.push(seen.call);
    else if ("request" in seen) requests.push(seen.request);
    else if ("line" in seen) said.push(() => seen.line);
  });
  const mute = hearLines?.((read) => void said.push(read));
  const close = () => {
    stop();
    deaf();
    mute?.();
    delete held[OPEN];
  };
  /** Read when it is asked: a span learns more until it ends. */
  const leaves = ({ told, raw }: { told: Told; raw: object }) => {
    const sent = wire(told, raw as Record<string, unknown>, true);
    return Object.fromEntries(Object.entries(raw).filter(([name, value]) => name in told.fields && (name in sent || value === undefined || value === null)));
  };
  return {
    of: (what) => all.filter(({ told }) => told.id === what["~vigie"].id).map(leaves) as never,
    runs,
    calls,
    get requests() {
      leaveNow?.();
      return requests;
    },
    get lines() {
      leaveNow?.();
      lines.splice(0, Infinity, ...said.flatMap((read) => read() ?? []));
      return lines;
    },
    clear: () => [all, runs, calls, requests, lines, said].forEach((each) => each.splice(0)),
    [Symbol.dispose]: close,
  };
}
