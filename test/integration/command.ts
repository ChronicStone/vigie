import { resolve } from "node:path";

/** How the tests start Vigie: from source, or the compiled binary when VIGIE_BIN names one, so both pass the same suite. */
const binary = process.env.VIGIE_BIN ? resolve(process.env.VIGIE_BIN) : "";
export const vigie = (...args: string[]) => (binary ? [binary, ...args] : ["bun", "cli/vigie.ts", ...args]);

/** A port nobody holds, so two runs on one machine never talk to each other's server. */
export function freePort() {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port!;
}
