import { type Begun, connect, type Told, VERSION } from "./runtime.ts";
import { type Said, type Values, wire } from "./events.ts";

export type Test = Disposable & {
  /** What was said with this one, in order, as it was given. A field that the event does not declare, or refuses, never leaves: it is not here either. */
  of<F>(what: Said<F>): Values<F>[];
  clear(): void;
};
/**
 * Listens instead of sending: ``using` it, or dispose of it.
 *
 *     using telemetry = vigie.test();
 *     await pay(order);
 *     expect(telemetry.of(checkout.paid)).toEqual([{ order: "7781", total: 42.5 }]);
 */
export function test(): Test {
  const all: { told: Told; raw: object }[] = [];
  const keep = (told: Told, _: unknown, raw: object) => void all.push({ told, raw });
  const nothing: Begun = { within: (work) => work(), step: (_, work) => work(), end() {} };
  const stop = connect({ version: VERSION, side: "server", emit: keep, measure: keep, begin: (told, raw) => (keep(told, 0, raw), nothing) }, true);
  /** Read when it is asked: a span learns more until it ends. */
  const leaves = ({ told, raw }: { told: Told; raw: object }) => {
    const sent = wire(told, raw as Record<string, unknown>, true);
    return Object.fromEntries(Object.entries(raw).filter(([name, value]) => name in told.fields && (name in sent || value === undefined || value === null)));
  };
  return { of: (what) => all.filter(({ told }) => told.id === what["~vigie"].id).map(leaves) as never, clear: () => void all.splice(0), [Symbol.dispose]: stop };
}
