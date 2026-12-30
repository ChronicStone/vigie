/** The words of the note, and how long it is between two of them. */
const [NOTE, BETWEEN] = [["Thank", "you", "for", "your", "order"], 80];
/** Less than a note takes from its first word to its last. */
export const NOTE_MS = (NOTE.length - 1) * BETWEEN;

/** The carrier that the shop asks for its labels, and to come for the parcels. It refuses each thing once, and takes its time when it is told to. */
export function startParcelo() {
  /** By order: the trace that each call to it said it was in. */
  const calls = new Map<string, string[]>();
  let isSlow = false;
  let pickups = 0;
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      if (request.url.endsWith("/pickups")) return pickups++ ? Response.json({}, { status: 201 }) : new Response("Busy", { status: 503 });
      // A model, which writes one word after the other.
      if (request.url.endsWith("/notes")) return new Response(new ReadableStream({ async start(to) { for (const word of NOTE) { to.enqueue(`${word} `); await Bun.sleep(BETWEEN); } to.close(); } }), { headers: { "content-type": "text/plain" } });
      const { order } = (await request.json()) as { order: string };
      const asked = calls.get(order) ?? [];
      calls.set(order, [...asked, request.headers.get("traceparent")?.split("-")[1] ?? "none"]);
      if (isSlow) await Bun.sleep(1_500);
      else if (!asked.length) return new Response("Busy", { status: 503 });
      return Response.json({ label: `label of ${order}` }, { status: 201 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    slow: () => void (isSlow = true),
    pickups: () => pickups,
    tracesOf: (order: string) => calls.get(order) ?? [],
    stop: () => server.stop(true),
  };
}
export type Parcelo = ReturnType<typeof startParcelo>;
