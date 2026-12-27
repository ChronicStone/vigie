import { type PageOptions } from "./options.ts";
import { patternIn } from "./routes.ts";
import { start, type Written } from "./start.ts";

/** Of a framework whose routes are folders, and whose router cannot be asked: the build reads the folders. */
export type Named = PageOptions & { routes?: string[] };

export function startNamed({ routes = [] }: Named, written?: Written) {
  start(written, patternIn(routes));
}
