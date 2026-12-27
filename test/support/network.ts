import { mock, spyOn } from "bun:test";
import { handleApp } from "../../server/app.ts";

/**
 * The internet as these tests see it: Vigie answers at `vigie`, and each name in `at` is a server on this machine. Nothing
 * else exists: whoever asks for another address gets an error, and `strangers` remembers it.
 */
export function network(vigie: string) {
  const at = new Map<string, string>();
  const private_ = new Map<string, string>();
  const asked: string[] = [];
  const strangers: string[] = [];
  const real = globalThis.fetch;
  let visitor = 0;
  const reach = async (input: Request | string | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const { origin, pathname, search, hostname } = new URL(request.url);
    // Each request comes from another address, so the limit on sign-ins of one visitor does not slow the tests.
    if (origin === vigie) return handleApp(request, `10.0.${visitor >> 8}.${visitor++ & 255}`);
    if (hostname === "127.0.0.1") return real(request);
    asked.push(origin + pathname);
    const local = at.get(origin);
    if (local) return real(new Request(local + pathname + search, request), { redirect: init?.redirect });
    strangers.push(request.url);
    throw new TypeError(`Nobody is at ${origin}`);
  };
  spyOn(globalThis, "fetch").mockImplementation(reach as typeof fetch);
  // Names resolve to somewhere public, except those said to be on a private network.
  void mock.module("node:dns/promises", () => ({ lookup: async (host: string) => [{ address: private_.get(host) ?? "93.184.215.14", family: 4 }] }));
  return { at, resolvesTo: private_, asked, strangers };
}
