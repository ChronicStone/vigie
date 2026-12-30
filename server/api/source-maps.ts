import { RELEASED } from "../../sdk/paths.ts";
import { visit } from "../access/door.ts";
import { noteBuilt } from "../ingest/from-page.ts";
import { forgetFrames } from "../ingest/sentry/frames.ts";
import { BodyRefused, readBody } from "../ingest/body.ts";
import { DEBUG_ID, MAX_SOURCE_MAP_BYTES } from "../lib/source-map.ts";
import { audit } from "../state/audit.ts";
import { repairSoon } from "../state/issues.ts";
import { saveMap } from "../state/source-maps.ts";
import { HttpError, route } from "./http.ts";
import { projectHere } from "./place.ts";

/** What `vigie sourcemaps` and the plugin of a build send, one map a request. `version`: what its pages will say they are. Nobody can read a map back. */
route("POST", RELEASED.sourceMaps, "releases:write", async ({ request, url, actor }) => {
  const id = url.searchParams.get("id")?.toLowerCase() ?? "";
  if (!DEBUG_ID.test(id)) throw new HttpError(400, "A source map is named by the debug ID of its file.");
  const project = visit(actor.access, "releases:write", projectHere());
  let sent: unknown;
  try {
    sent = JSON.parse(new TextDecoder().decode(await readBody(request, 2 * MAX_SOURCE_MAP_BYTES)));
  } catch (error) {
    throw new HttpError(error instanceof BodyRefused ? error.status : 400, error instanceof BodyRefused ? error.message : "This is not JSON.");
  }
  const saved = await saveMap(project, id, sent);
  if (!saved) throw new HttpError(400, `This is not a version 3 source map under ${MAX_SOURCE_MAP_BYTES / 1024 / 1024} MB.`);
  const version = url.searchParams.get("version")?.slice(0, 200);
  if (version) noteBuilt(project, version);
  forgetFrames();
  repairSoon(project);
  audit(actor, "Stored a source map", { target: { type: "source map", id }, permission: "releases:write", at: { project } });
  return saved;
});
