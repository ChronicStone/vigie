/** Says that a value is only a stand-in, and for what. The SDK reads it too, in `sdk/point.ts`. */
export const STAND_IN: unique symbol = Symbol.for("vigie.stand-in") as never;
export type StandIn = { name: string; from: string; why?: string };

/**
 * Something that can be called, constructed, extended and read, and does nothing. Definitions are read without starting
 * your app, so what only exists in a started one, such as a mailer or a database, is one of these.
 */
export function standIn(as: StandIn): object {
  const self: object = new Proxy(function () {} as object, {
    get(target, key) {
      if (key === STAND_IN) return as;
      // Not a promise, or `await` would wait for it forever.
      if (key === "then") return undefined;
      if (key === "prototype") return (target as { prototype: object }).prototype;
      if (key === Symbol.toPrimitive || key === "toString") return () => `${as.name} (not started)`;
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      return self;
    },
    has: () => true,
    set: () => true,
    apply: () => self,
    construct: () => ({}),
  });
  return self;
}
