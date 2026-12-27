/** Vigie takes 16 MB in one request. In characters: one may weigh three bytes. */
export const LARGEST = 5_000_000;

/** How much text is in it, near enough. What holds itself is not followed for ever. */
function textIn(value: unknown, deep = 8): number {
  if (typeof value === "string") return value.length;
  if (typeof value !== "object" || value === null || !deep) return 8;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  let size = 0;
  for (const [key, held] of Object.entries(value)) size += key.length + 8 + textIn(held, deep - 1);
  return size;
}
/** In their order, cut where they would be too large to leave together. One that is too large by itself leaves alone. */
export function inParts<Of>(all: readonly Of[], read: (one: Of) => unknown = (one) => one): Of[][] {
  const parts: Of[][] = [];
  let size = Infinity;
  for (const one of all) {
    const more = textIn(read(one));
    if (size + more > LARGEST) {
      parts.push([]);
      size = 0;
    }
    parts.at(-1)!.push(one);
    size += more;
  }
  return parts;
}

type Exporter = { export(all: any[], done: (result: any) => void): void };
/** An exporter of OpenTelemetry sends all it is given at once. */
export function exportInParts<Of extends Exporter>(exporter: Of): Of {
  const send = exporter.export.bind(exporter);
  // The rest of a span or a record says the same for all of them, such as whose it is.
  const read = ({ attributes, events, body }: Record<string, unknown>) => [attributes, events, body];
  exporter.export = (all, done) => {
    const parts = inParts(all, read);
    if (parts.length < 2) return send(all, done);
    let left = parts.length;
    let said: { code: number } | undefined;
    for (const part of parts) send(part, (result) => {
      if (!said?.code) said = result;
      if (!--left) done(said);
    });
  };
  return exporter;
}

const gone = /* @__PURE__ */ new WeakSet<object>();
/** For a sender that throws and is then given the same ones again: what left does not leave twice. */
export async function sendInParts<Of extends object>(all: readonly Of[], send: (part: Of[]) => Promise<unknown>) {
  for (const part of inParts(all.filter((one) => !gone.has(one)))) {
    await send(part);
    for (const one of part) gone.add(one);
  }
}
