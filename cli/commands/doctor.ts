import { type Arrived } from "../../server/api/heard.ts";
import { vigieHere } from "../../sdk/setup.ts";
import { appsIn, hasServer } from "../apps.ts";
import { ENDS, Misused, Refused } from "../ending.ts";
import { bad, bold, dim, ok, told, VIGIE } from "../say.ts";
import { ask } from "./ask.ts";
import { checkConnection, endOf } from "./connect.ts";
import { versionOfServer } from "./server-version.ts";

const DAY = 24 * 3_600_000;
const ago = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 1 ? "a moment ago" : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
};

/** From the side of the app: whether Vigie answers, whether you may read it, and which apps of this folder it hears. */
export async function doctor(root: string, { url: given, token }: { url?: string; token?: string }): Promise<number> {
  const url = given ?? process.env.VIGIE_URL ?? (await vigieHere())?.url;
  if (!url) throw new Misused("No Vigie runs on this machine. Say where yours is: vigie doctor --url https://vigie.example.com");
  const found = await checkConnection({ url, token });
  told({ url, checks: found });
  for (const { good, says, fix } of found) {
    (good ? ok : bad)(says);
    if (fix) console.log(`  ${dim(fix)}`);
  }
  const ends = endOf(found);
  if (ends) return ends;
  const address = new URL(url).origin;
  const version = await versionOfServer({ url: address, token });
  if (typeof version === "string") ok(`It is Vigie ${version}`);

  const { arrived } = await ask<Arrived>(address, `/api/arrived?since=${Date.now() - DAY}`, { token }).catch((error: unknown) => {
    if (error instanceof Refused && /No such route/.test(error.message)) throw new Refused("Which apps it hears is said by Vigie 2.4 and later.");
    throw error;
  });
  const apps = appsIn(root);
  console.log(`\n${bold(apps.length ? "The apps of this folder, in the last day" : "What arrived in the last day")}`);
  const known = new Set(apps.map(({ name }) => name));
  let silent = 0;
  for (const app of apps) {
    const its = arrived.filter(({ service }) => service === app.name);
    if (its.length) ok(`${app.name}  ${its.map(({ environment, last }) => `${environment || "no environment"}, ${ago(Date.now() - last)}`).join("; ")}`);
    else {
      silent++;
      bad(`${app.name}  nothing`);
      console.log(`  ${dim(hasServer(app) ? `Start it and call a route. It needs VIGIE_URL and VIGIE_KEY where it runs: ${VIGIE} init` : "Open one of its pages. The build needs VIGIE_URL and VIGIE_BROWSER_KEY.")}`);
    }
  }
  const others = [...new Set(arrived.map(({ service }) => service))].filter((service) => !known.has(service));
  // An app that calls itself something else is found among these.
  if (others.length) console.log(`${apps.length ? "Others that it hears: " : ""}${others.slice(0, 20).join(", ")}${others.length > 20 ? ` and ${others.length - 20} more` : ""}`);
  told({ apps: apps.map(({ name }) => ({ name, arrived: arrived.filter(({ service }) => service === name) })), others });
  return silent ? ENDS.wrong : ENDS.done;
}
