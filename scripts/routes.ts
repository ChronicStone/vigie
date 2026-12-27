/** Writes web/src/routeTree.gen.ts, so the types can be checked on a clean checkout without a full build. */
import { join } from "node:path";
import { Generator, getConfig } from "@tanstack/router-generator";

const root = join(import.meta.dir, "..");

// The Vite plugin adds these lines itself. Without them the generated file would change between a check and a build.
const startTypes = `import type { getRouter } from './router.tsx'
import type { startInstance } from './start.ts'
declare module '@tanstack/react-start' {
  interface Register {
    ssr: true
    router: Awaited<ReturnType<typeof getRouter>>
    config: Awaited<ReturnType<typeof startInstance.getOptions>>
  }
}`;

const config = getConfig(
  { target: "react", routesDirectory: join(root, "web/src/routes"), generatedRouteTree: join(root, "web/src/routeTree.gen.ts"), routeTreeFileFooter: [startTypes], disableLogging: true },
  root,
);
await new Generator({ config, root }).run();
