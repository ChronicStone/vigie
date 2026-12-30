import { type Allowed, askForKey, vigieGiven, vigieHere } from "../../sdk/setup.ts";
import { Away, ENDS, Misused, Refused } from "../ending.ts";
import { bold, told } from "../say.ts";

type Asked = { kind?: string; name?: string; url?: string; services?: string };

/** A key for an app or for its pages, without a right of its own: somebody who is signed in to Vigie says yes in the browser. */
export async function token({ kind = "ingest", name, services, url = process.env.VIGIE_URL }: Asked): Promise<number> {
  const vigie = url ? await vigieGiven(url) : await vigieHere();
  if (!vigie) throw new Misused("No Vigie runs on this machine. Say where yours is: vigie token --url https://vigie.example.com");
  if (vigie.mode === "local") {
    console.log(`Vigie at ${vigie.url} runs on one machine and asks nobody for a key.`);
    return ENDS.done;
  }
  if (kind !== "ingest" && kind !== "browser") throw new Misused(`A token that reads or changes something is made by who gives that right, in ${vigie.url}/settings/keys`);
  const names = (services ?? name)?.split(",").map((each) => each.trim()).filter(Boolean);
  if (!names?.length) throw new Misused(`Say which app it is for: vigie token --kind ${kind} --name shop-api`);
  const allowed: Allowed | null = await askForKey(vigie, name ?? names[0]!, (asked) => console.error(`Say yes in Vigie. The code is ${bold(asked.code)}\n  ${asked.url}\n`), kind === "browser" ? { pages: names, server: false } : { pages: [], server: true }).catch((error: unknown) => {
    throw new Refused(error instanceof Error ? error.message : String(error));
  });
  if (!allowed) throw new Away(`No Vigie answers at ${vigie.url}.`);
  const keys = kind === "browser" ? allowed.pages : { [names[0]!]: allowed.key };
  told({ keys, environment: allowed.environment });
  for (const [of, key] of Object.entries(keys)) console.log(Object.keys(keys).length > 1 ? `${of}  ${key}` : key);
  return ENDS.done;
}
