import { join, resolve } from "node:path";
import { RELEASED } from "../../sdk/paths.ts";
import { appsIn, from } from "../apps.ts";
import { Away, ENDS, Misused } from "../ending.ts";
import { bad, ok, told, VIGIE } from "../say.ts";
import { type Vigie } from "./ask.ts";
import { fromCi, titleOfCommit } from "./ci.ts";
import { applied, read, sentOf, usualIn } from "./definitions.ts";
import { senderTo } from "./receipt.ts";

export type Release = { service?: string; version?: string; env?: string; maps?: string; part?: string; definitions?: string; "no-apply"?: boolean; strict?: boolean };

/** What the definitions of Vigie 1 are known by. Only a server reads those, so only its program has this. */
export type MarksOf = (folder: string) => Record<string, string>;

/** Those of this folder, and of each of its apps. A folder called `definitions` is how Vigie 1 kept them, on the server. */
const definedIn = (root: string, folders: readonly string[]) => [...new Set([root, ...folders])].map((folder) => usualIn(folder).filter((path) => path !== join(folder, "definitions"))).filter(({ length }) => length > 0);

/** The one line of a CI: the release, what `vigie.ts` says, and the source maps. A Vigie that is away stops none of it. */
export async function deploy(vigie: Vigie, root: string, { service, version: given, env, maps, part, definitions, "no-apply": leave, strict }: Release, marksOf?: MarksOf): Promise<number> {
  const ci = fromCi(process.env);
  const madeBy = ci && { ...ci, title: titleOfCommit() };
  const version = given ?? madeBy?.commit;
  const apps = appsIn(root);
  const services = service?.split(",").map((each) => each.trim()).filter(Boolean) ?? apps.map(({ name }) => name);
  if (!version) throw new Misused(`Say which version this is: ${VIGIE} deploy --version 1.4.2. In a CI, it is the commit that is built.`);
  if (!services.length) throw new Misused(`I find no app here that I know, so say what is released: ${VIGIE} deploy --service shop-api`);
  if (maps && services.length > 1) throw new Misused(`Say whose source maps these are: --service ${services[0]} --maps ${maps}`);
  told({ version, services });

  const sender = senderTo(vigie, { strict });
  // Said later, it is still the release of now.
  const at = Date.now();
  let heard = true;
  for (const each of services) heard = Boolean(await sender.send(`${each} ${version}`, RELEASED.deployments, { service: each, version, environment: env, madeBy, at })) && heard;
  if (heard) ok(`Declared ${services.join(", ")} ${version}`);
  if (maps) {
    const { sendReleaseMaps } = await import("./sourcemaps.ts");
    const sent = await sendReleaseMaps(sender, resolve(root, maps), { service: services[0]!, version });
    told({ maps: sent });
    if (sent) ok(`Sent ${sent} source maps`);
  }
  if (definitions && marksOf) {
    const files = marksOf(resolve(root, definitions));
    const said = await sender.send<{ notes: string[] }>("the definitions of Vigie 1", RELEASED.pushed, { files, commit: version });
    if (said?.answer.notes.length) for (const note of said.answer.notes) bad(note);
    else if (said) ok(`Vigie runs these ${Object.keys(files).length} definition files`);
  }
  const [defined, ...others] = leave ? [] : definedIn(root, apps.map(({ folder }) => folder));
  if (!defined) return sender.end();
  console.log(`\n${defined.map((path) => from(root, path)).join(" and ")}`);
  // One app at a time: which of them says what is told by the package it is in.
  for (const [path] of others) bad(`${from(root, path!)} is of another app, and was not applied. In its folder: ${VIGIE} apply`);
  const where = { ...vigie, env, part, note: madeBy?.title ?? version, inCi: true };
  const found = await read(defined);
  // What is wrong in them is wrong with or without Vigie.
  const code = found.problems.length || heard ? await applied(found, where).catch((error: unknown) => {
    if (error instanceof Away) return undefined;
    // What did not arrive before it was refused is still kept.
    sender.end();
    throw error;
  }) : undefined;
  if (code !== undefined) return code === ENDS.done ? sender.end() : (sender.end(), code);
  await sender.send("the definitions", RELEASED.apply, { ...sentOf(found, where), made: at });
  return sender.end();
}
