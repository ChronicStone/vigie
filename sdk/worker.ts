/** For a Worker of Cloudflare: all of `vigie`, and `vigie.worker`, which goes around what the Worker exports. */
export * from "./index.ts";
export * as vigie from "./in-worker.ts";
export type { EnvOf, Handlers, WorkerOptions } from "./in-worker.ts";
