/**
 * A site whose server has `@vigiejs/web` and never calls `vigie.start()`. That package follows the requests and sends to
 * Vigie already, so what the app says goes the same way: in the same request, of the same service.
 */
type Fields = Record<string, unknown>;
type Around = { unit: object; trace: string; span?: string; context: Fields };
type Web = { url: string; key?: string; about: { service: string; release?: string; environment?: string }; send(fields: Fields): void; around(): Around | undefined };

let isOpen = false;
/** What is around the code that runs: `known`, or else the request as that package has it. One older than 2.4 says nothing of it. */
export function site<T extends { trace?: string; unit?: unknown; context?: object }>(known: T): T {
  const there = (globalThis as { [name: symbol]: Partial<Web> | undefined })[Symbol.for("vigie.server")];
  if (!there?.around || !there.about) return known;
  open(there as Web);
  return known.trace || known.unit ? known : { ...there.around(), ...known };
}
// As soon as the app has this: the loggers are heard from then on, and the first request writes its lines before it says an event.
queueMicrotask(() => void site({}));
function open({ url, key, about, send }: Web) {
  if (isOpen) return;
  isOpen = true;
  // The number of the build is for its stacks, and is no field of an event.
  // Loaded only here: a page carries nothing of it. Whoever connected meanwhile is who the app chose. If this fails, what waits says so by itself.
  import("./start.ts").then(({ eventOf, isConnected, open }) => void (isConnected() || open({ ...about, url, key }, (told, fields, time, around) => send({ build: undefined, time, ...eventOf(told, fields, around) }))), () => {});
}
