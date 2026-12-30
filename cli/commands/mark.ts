import { spawn } from "node:child_process";
import { Away, Misused } from "../ending.ts";
import { itsOutput, told } from "../say.ts";
import { type Vigie } from "./ask.ts";
import { fromCi } from "./ci.ts";
import { type Sender, senderTo } from "./receipt.ts";

export type Mark = { title: string; kind?: string; env?: string; service?: string; detail?: string; link?: string; at?: string; until?: string };

/** What the marker says, with what the CI knows. */
export function markerOf({ title, link, env, ...rest }: Mark, ci = fromCi(process.env)) {
  const { url, ...known } = ci ?? {};
  return { title, ...rest, environment: env, url: link ?? url, ...known };
}

const run = (command: readonly string[]) =>
  new Promise<number>((done) => {
    const child = spawn(command[0]!, command.slice(1), { stdio: itsOutput() });
    child.on("error", (error) => {
      console.error(error.message);
      done(127);
    });
    child.on("exit", (status, signal) => done(status ?? (signal ? 1 : 0)));
  });

/** How long Vigie may keep a command from starting, and from ending, in ms. The renewal of a sign-in counts. */
const PATIENCE = 5_000;

/** One moment, or with its end already known. */
export async function mark(vigie: Vigie, wanted: Mark, { strict = false } = {}): Promise<{ id: string | null; code: number }> {
  const sender = senderTo(vigie, { strict });
  const added = await sender.send<{ id: string }>(`the marker "${wanted.title}"`, "/api/markers", { at: Date.now(), ...markerOf(wanted) });
  told({ id: added?.answer.id ?? null });
  return { id: added?.answer.id ?? null, code: sender.end() };
}

/**
 * The marker lasts as long as the command runs. The command runs once, whatever Vigie says, and the code is always its own: a CI that
 * starts again what failed must not run it twice because of a marker. `find`: Vigie, with the sign-in of this machine renewed.
 */
export async function markAround(url: string, find: () => Promise<Vigie>, wanted: Mark, command: readonly string[], patience = PATIENCE): Promise<{ id: string | null; code: number }> {
  const from = Date.now();
  const says = `the marker "${wanted.title}"`;
  const ask = async <T>(does: (sender: Sender) => Promise<T>) => {
    const until = Date.now() + patience;
    let timer: Timer | undefined;
    const late = new Promise<Vigie>((done) => void (timer = setTimeout(() => done({ url, token: "", away: new Away(`No Vigie answers at ${url}, in ${Math.ceil(patience / 1000)} s.`) }), patience)));
    const vigie = await Promise.race([find(), late]).finally(() => clearTimeout(timer));
    return does(senderTo(vigie, { within: Math.max(1, until - Date.now()) }));
  };
  let refused = false;
  const warn = (error: unknown) => {
    if (error instanceof Misused) throw error;
    refused = true;
    const { message } = error as Error;
    told({ warning: message });
    console.error(`! ${message}`);
    return undefined;
  };
  // This one is only tried: what is kept for later is the whole marker, once it is known when it ended.
  const added = await ask((tried) => tried.send<{ id: string }>(says, "/api/markers", markerOf(wanted))).catch(warn);
  const id = added?.answer.id ?? null;
  const code = await run(command);
  const until = Date.now();
  if (!refused) {
    await ask(async (sender) => {
      if (id) await sender.send(`the end of the marker "${wanted.title}"`, "/api/markers/end", { id, until });
      else await sender.send(says, "/api/markers", { at: from, ...markerOf(wanted), until });
      sender.end();
    }).catch(warn);
  }
  told({ id, commandCode: code });
  return { id, code };
}
