import { createHash } from "node:crypto";

/**
 * The name of the map of one file of one build. Whoever sends it and whoever looks for it make the same one, so nothing has
 * to be written in the file. The plugin of @vigiejs/web makes it too: see packages/web/src/plugin/maps.ts.
 */
export function mapId(build: string, file: string) {
  const hex = createHash("sha256").update(`${build}/${file}`).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}
/** What a server is: it has no other name for its build. */
export const buildOf = (service: string, version: string) => `${service}@${version}`;
