import { createCsrfMiddleware, createMiddleware, createStart } from "@tanstack/react-start";
import { namedProject } from "./lib/project.ts";
import { asking } from "./lib/refusal.ts";

/** Every call says which project the screen shows. The server checks that whoever asks may read it. */
const ofProject = createMiddleware({ type: "function" }).client(({ next }) => {
  const project = namedProject();
  return next(project ? { headers: { "x-vigie-project": project } } : undefined);
});

/** What another website makes a browser ask is refused. server/app.ts compares the origin with our public address: this server may be behind a proxy, and only sees its own. */
const fromHere = createCsrfMiddleware({ filter: ({ handlerType }) => handlerType === "serverFn", origin: () => true, referer: false, allowRequestsWithoutOriginCheck: true });

/** A pure SPA: the server sends one static shell, every screen renders in the browser. */
export const startInstance = createStart(() => ({ defaultSsr: false, requestMiddleware: [fromHere], functionMiddleware: [ofProject], serverFns: { fetch: asking } }));
