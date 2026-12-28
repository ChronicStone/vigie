/** In a page there is one visitor. A value holds while `work` begins; what comes after an `await` asks the page. */
const place = ((globalThis as unknown as Record<symbol, unknown>)[Symbol.for("vigie@1.around")] ??= {}) as { now?: object };
export const around = { storage: undefined, kept: () => false, over: (all: object) => ({ ...all, ...place.now }), run<T>(value: object, work: () => T): T { const before = place.now; place.now = { context: {}, ...before, ...value }; try { return work(); } finally { place.now = before; } } };
