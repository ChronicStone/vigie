import { type config as whole } from "../server/config.ts";

/**
 * What the CLI has where a server has its settings: `scripts/build-cli.ts` puts this there. Definitions are checked with the
 * words of the server, and reading those must not make its folder on the machine of a CI.
 */
const known = { taskMetrics: "vigie.tasks" } satisfies Partial<typeof whole>;
export const config = new Proxy(known as typeof whole, {
  get(its, key) {
    if (!(key in its)) throw new Error(`The CLI has no setting called ${String(key)}: it is of a server.`);
    return Reflect.get(its, key) as unknown;
  },
});
