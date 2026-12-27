import { keepApart, type Refusal, type StoreApart } from "./apart.ts";
import { type From } from "./body.ts";
import type { TakenEarly } from "./taken-early.ts";

type Handle = (request: Request, peer?: string) => Promise<Response>;
/** In ms. As long as the proxy in front of Vigie waits for it. */
const PATIENCE = 30_000;
/** In ms. Some apps give up on an answer after five seconds, and have lost some of them on tries before this one. */
const SOON = 2_000;
/** Each that waits holds what its app sent, and so does each on its way to the disk. A server that starts has little memory to spare. */
const MOST = 200;
const MOST_BYTES = 8 * 1024 * 1024;
/** On disk: five minutes of an app that sends every second, with room for more. Past it an app waits, then is told to send again. */
const MOST_KEPT = { files: 2_000, bytes: 32 * 1024 * 1024 };
/** In ms. How long the open waits for a reader with no room for now, and then how often it tries again beside what comes. */
const FOR_ROOM = 10_000;
/** What waits is in memory whole. Of a page or of nobody, only what is this small does, and says so. */
const SMALL: Record<From, number> = { server: Infinity, page: 1024 * 1024, stranger: 256 * 1024 };
const AGAIN = 5_000;
/** What an app sends of its telemetry. Whoever sends it reads nothing in the answer but that it was taken. */
const TELEMETRY = /^(\/otlp)?\/v1\/(traces|logs|metrics)$/;

/**
 * The door for what apps send, and for those who open a page, open from the first moment of a start. An upgrade of the store can take ten seconds, and some
 * apps drop what they have after three: here it waits for Vigie rather than be refused, as in the proxy in front of it. What waits longer than a moment is
 * written to the disk before it is answered, for a start may be stopped or fail, and is read before anything that comes later.
 */
export function whileStarting(handle: Handle, { patience = PATIENCE, soon = SOON, most = MOST, mostBytes = MOST_BYTES, mostKept = MOST_KEPT, forRoom = FOR_ROOM, again = AGAIN, disk, store = async () => [], aside = () => {}, from = () => "server" }: { /** Whom the key is of, before anything is taken. Each kind waits in a line of its own, and nobody writes on the disk without a key. */ from?: (request: Request) => From; patience?: number; soon?: number; most?: number; mostBytes?: number; mostKept?: { files: number; bytes: number }; forRoom?: number; again?: number; /** Without one, nothing is taken before the open: it waits. */ disk?: TakenEarly; store?: StoreApart; /** Told of each that is kept and not read again. */ aside?: (refusal: Refusal, path: string) => void } = {}) {
  const { promise: opened, resolve } = Promise.withResolvers<true>();
  const within = (ms: number) => {
    const { promise: tooLong, resolve: giveUp } = Promise.withResolvers<false>();
    const timer = setTimeout(giveUp, ms, false);
    return Promise.race([opened, tooLong]).finally(() => clearTimeout(timer));
  };
  let isOpen = false;
  const waiting: Record<From, number> = { server: 0, page: 0, stranger: 0 };
  let bytes = 0;
  const starting = () => Response.json({ error: "Vigie is starting. Send it again." }, { status: 503, headers: { "retry-after": "2" } });

  /** Null when it has no place, or does not say how large it is: it goes on waiting. An answer of 200 is a promise: by then it is on the disk. */
  async function take(request: Request, by: From, peer?: string): Promise<Response | null> {
    if (by === "stranger") return null;
    // Anyone can send as a page, so half of the place is not for them.
    const share = by === "page" ? 0.5 : 1;
    const size = Number(request.headers.get("content-length") ?? Number.NaN);
    if (!TELEMETRY.test(new URL(request.url).pathname) || !disk || !(bytes + size <= mostBytes * share)) return null;
    const held = disk.held();
    if (held.files >= mostKept.files * share || held.bytes + bytes + size > mostKept.bytes * share) return null;
    bytes += size;
    try {
      const body = await request.arrayBuffer().catch(() => null);
      if (!body || request.signal.aborted) return starting();
      // It opened while the rest of this one came.
      if (isOpen) return await handle(new Request(request.url, { method: "POST", headers: request.headers, body }), peer);
      disk.keep(request, body, peer);
    } catch (error) {
      console.error(`What an app sends while Vigie starts cannot be written to its folder, so it is asked to send it again: ${error instanceof Error ? error.message : String(error)}`);
      return starting();
    } finally {
      bytes -= size;
    }
    return (request.headers.get("content-type") ?? "").includes("protobuf") ? new Response(new Uint8Array(0), { headers: { "content-type": "application/x-protobuf" } }) : Response.json({ partialSuccess: {} });
  }

  /** False when some of it still waits: the queue is full, the masking rules cannot be read, or the store is away again. */
  async function readTaken(): Promise<boolean> {
    if (!disk) return true;
    const refused = new Map<number, number>();
    const isDone = await disk.drain(async ({ of, request, peer }, lines) => {
      // One that breaks its reader holds up no other.
      const status = await keepApart(of, lines, () => handle(request, peer)).then((answer) => answer.status, () => 500);
      if (status === 429 || status >= 500) return false;
      if (status >= 400) refused.set(status, (refused.get(status) ?? 0) + 1);
      return true;
    }, store, aside);
    for (const [status, n] of refused) console.warn(`${n} of the payloads that came while Vigie started ${n === 1 ? "was" : "were"} refused with a ${status}.`);
    return isDone;
  }
  /** Until nothing is left. Whatever goes wrong with that folder, Vigie opens, and it is tried again. */
  async function readAll() {
    for (let said = ""; ; await Bun.sleep(isOpen ? again : Math.min(500, forRoom))) {
      try {
        if (await readTaken()) return;
      } catch (error) {
        if (said !== String(error)) console.error(`What came while Vigie started waits on disk, and is read again in a moment: ${String(error)}`);
        said = String(error);
      }
    }
  }

  return {
    async open() {
      const reading = readAll();
      await Promise.race([reading, Bun.sleep(forRoom)]);
      isOpen = true;
      resolve(true);
      // One may have been written as the last ones were read.
      void reading.then(readAll);
    },
    async fetch(request: Request, peer?: string): Promise<Response> {
      if (isOpen) return handle(request, peer);
      // Whoever asks this wants to know it now.
      if (new URL(request.url).pathname === "/health") return starting();
      const by = from(request);
      const isSmall = !request.body || Number(request.headers.get("content-length") ?? Number.NaN) <= SMALL[by] || by === "server";
      if (waiting[by] >= most || !isSmall) return starting();
      waiting[by]++;
      try {
        if (!(await within(soon))) {
          // Its app no longer listens, and has sent the same again: it would count twice.
          if (request.signal.aborted) return starting();
          const answer = isOpen ? null : await take(request, by, peer);
          if (answer) return answer;
          if (!(await within(patience - soon))) return starting();
        }
        return request.signal.aborted ? starting() : await handle(request, peer);
      } finally {
        waiting[by]--;
      }
    },
  };
}
