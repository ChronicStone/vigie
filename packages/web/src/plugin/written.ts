import { type IncomingMessage, type ServerResponse } from "node:http";
import { SourceMap } from "node:module";
import { type ViteDevServer } from "vite";

const PLACE = /(https?:\/\/[^\s/()]+)(\/[^\s()]+?):(\d+):(\d+)/g;
const MOST = 100_000;
/** Vite has the path of a file without where the app is served, and without the number it adds when the file changes. */
const known = (path: string, base: string) => (path.startsWith(base) ? `/${path.slice(base.length)}` : path).replace(/([?&])t=\d+(&|$)/, "$1").replace(/[?&]$/, "");

async function asWritten(stack: string, { environments, config }: ViteDevServer) {
  const maps = new Map<string, SourceMap | undefined>();
  for (const [, , path] of stack.matchAll(PLACE)) {
    if (maps.has(path!) || path!.includes("/node_modules/")) continue;
    const { transformResult } = (await environments.client.moduleGraph.getModuleByUrl(known(path!, config.base))) ?? {};
    const map = transformResult?.map;
    maps.set(path!, map && "mappings" in map && map.mappings ? new SourceMap(JSON.parse(JSON.stringify(map))) : undefined);
  }
  return stack.replace(PLACE, (place, site: string, path: string, line: string, column: string) => {
    const found = maps.get(path)?.findEntry(Number(line) - 1, Number(column) - 1);
    return found && "originalLine" in found && found.originalLine !== undefined ? `${site}${path}:${found.originalLine + 1}:${found.originalColumn + 1}` : place;
  });
}

/** Where the page asks. Nothing of it is in a build. */
export const placeOf = (base: string) => `${new URL(base || "/", "http://vigie").pathname.replace(/\/?$/, "/")}@vigie/written`;
export function answers(server: ViteDevServer) {
  const place = placeOf(server.config.base);
  server.middlewares.use((request: IncomingMessage, response: ServerResponse, next: () => void) => {
    if (request.url !== place || request.method !== "POST") return next();
    let stack = "";
    request.setEncoding("utf8");
    request.on("data", (part: string) => void (stack = (stack + part).slice(0, MOST)));
    request.on("end", () => {
      const say = (text: string) => response.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" }).end(text);
      asWritten(stack, server).then(say, () => say(stack));
    });
  });
}
