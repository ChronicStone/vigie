import { type Begun, connect, type Told, VERSION } from "./runtime.ts";
import { type Said, type Values } from "./events.ts";

export type Test = Disposable & {
  /** What was said with this one, in order, as it was given. */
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
  return { of: (what) => all.filter(({ told }) => told.id === what["~vigie"].id).map(({ raw }) => raw) as never, clear: () => void all.splice(0), [Symbol.dispose]: stop };
}
