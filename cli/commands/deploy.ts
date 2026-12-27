import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { appsIn, from } from "../apps.ts";
import { bad, ok, VIGIE } from "../say.ts";
import { tell, type Vigie } from "./ask.ts";
import { fromCi, titleOfCommit } from "./ci.ts";
import { apply, USUAL } from "./definitions.ts";

export type Release = { service?: string; version?: string; env?: string; maps?: string; part?: string; definitions?: string; "no-apply"?: boolean };

/** In this folder, or in one of its apps. A folder called `definitions` is how Vigie 1 kept them, on the server. */
const definedIn = (root: string, folders: readonly string[]) => [root, ...folders].flatMap((folder) => USUAL.filter((each) => each !== "definitions").map((each) => join(folder, each))).find(existsSync);

/** The one line of a CI: the release, what `vigie.ts` says, and the source maps. */
export async function deploy(vigie: Vigie, root: string, { service, version: given, env, maps, part, definitions, "no-apply": leave }: Release): Promise<number> {
  const ci = fromCi(process.env);
  const madeBy = ci && { ...ci, title: titleOfCommit() };
  const version = given ?? madeBy?.commit;
  const apps = appsIn(root);
  const services = service?.split(",").map((each) => each.trim()).filter(Boolean) ?? apps.map(({ name }) => name);
  if (!version) throw new Error(`Say which version this is: ${VIGIE} deploy --version 1.4.2. In a CI, it is the commit that is built.`);
  if (!services.length) throw new Error(`I find no app here that I know, so say what is released: ${VIGIE} deploy --service shop-api`);
  if (maps && services.length > 1) throw new Error(`Say whose source maps these are: --service ${services[0]} --maps ${maps}`);

  for (const each of services) await tell(vigie, "/api/deployments", { service: each, version, environment: env, madeBy });
  ok(`Declared ${services.join(", ")} ${version}`);
  if (maps) {
    const { sendReleaseMaps } = await import("./sourcemaps.ts");
    ok(`Sent ${await sendReleaseMaps(vigie, resolve(root, maps), { service: services[0]!, version })} source maps`);
  }
  if (definitions) {
    const { marksOf } = await import("../../server/definitions/files.ts");
    const files = marksOf(resolve(root, definitions));
    const { notes } = await tell<{ notes: string[] }>(vigie, "/api/definitions/pushed", { files, commit: version });
    if (notes.length) for (const note of notes) bad(note);
    else ok(`Vigie runs these ${Object.keys(files).length} definition files`);
  }
  const defined = leave ? undefined : definedIn(root, apps.map(({ folder }) => folder));
  if (!defined) return 0;
  console.log(`\n${from(root, defined)}`);
  return apply(defined, { ...vigie, env, part, note: madeBy?.title ?? version, inCi: true });
}
