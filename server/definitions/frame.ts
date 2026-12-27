import { HttpError } from "../api/http.ts";
import { framed } from "../lib/headers.ts";
import { definitionsOf } from "./store.ts";

/** The page one component of the team's own is drawn in. Its values and its colours come in a message from the page around it. */
export function frameOf(project: string, name: string): Response {
  const { components } = definitionsOf(project).manifest;
  if (!Object.hasOwn(components, name)) throw new HttpError(404, "This component is not in the version that is live.");
  // Only its own closing tag may end the script.
  const script = components[name]!.script.replace(/<\/(script)/gi, "<\\/$1").replaceAll("<!--", "<\\!--");
  return framed(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Component</title><style>html,body{margin:0;background:transparent}body{color:var(--text);font:400 13.5px/20px system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow:hidden}</style></head><body><div id="root"></div><script>${script}</script></body></html>`);
}
