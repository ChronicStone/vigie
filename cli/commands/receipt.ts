/** What a CI had to tell Vigie, on a day when Vigie does not answer: a release does not wait for it, and nothing of it is lost. */
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { Away, ENDS, Misused, Refused } from "../ending.ts";
import { bad, bold, ok, told, VIGIE } from "../say.ts";
import { ask, type Vigie } from "./ask.ts";

export const RECEIPT = "vigie-receipt.json";
/** It holds what is sent, and no token. Source maps are zipped. No command is in it: sending it again runs nothing. */
type Call = { to: string; says: string; path: string; body?: object; zipped?: string; /** Why Vigie refused it. */ refused?: string };
type Receipt = { vigie: 1; calls: Call[] };

function read(file: string): Receipt {
  let found: Partial<Receipt> | undefined;
  try {
    found = JSON.parse(readFileSync(file, "utf8")) as Partial<Receipt>;
  } catch {}
  if (found?.vigie !== 1 || !Array.isArray(found.calls)) throw new Misused(`${file} is not a receipt of Vigie.`);
  return found as Receipt;
}
const write = (file: string, calls: Call[]) => (calls.length ? writeFileSync(file, `${JSON.stringify({ vigie: 1, calls } satisfies Receipt)}\n`) : rmSync(file, { force: true }));

/** "shop-api 1.4.2, 12 source maps". */
function inWords(calls: readonly Call[]) {
  const maps = calls.filter(({ zipped }) => zipped).length;
  return [...new Set(calls.filter(({ zipped }) => !zipped).map(({ says }) => says)), ...(maps ? [maps === 1 ? "a source map" : `${maps} source maps`] : [])].join(", ");
}

export type Sender = {
  readonly url: string;
  /** What Vigie answered, or nothing when it is away: then it goes in the receipt. What it refuses is thrown. */
  send<T>(says: string, path: string, body: object | Uint8Array<ArrayBuffer>): Promise<{ answer: T } | undefined>;
  /** Writes down now what did not arrive: from then on nothing of it is only here. Gives the file, when it holds something of this command. */
  keep(): string | undefined;
  /** Keeps what is left, says so, and gives the code to end with. */
  end(): number;
};
export function senderTo(vigie: Vigie, { strict = false, file = RECEIPT, within }: { strict?: boolean; file?: string; /** How long each may take, in ms. */ within?: number } = {}): Sender {
  const left: Call[] = [];
  let kept = 0;
  let { away } = vigie;
  const keep = () => {
    // A build that calls several commands leaves one receipt.
    if (kept < left.length) write(file, [...(existsSync(file) ? read(file).calls : []), ...left.slice(kept)]);
    kept = left.length;
    return kept ? file : undefined;
  };
  return {
    url: vigie.url,
    keep,
    async send<T>(says: string, path: string, body: object | Uint8Array<ArrayBuffer>) {
      // One that is away is not waited for again and again.
      if (!away) {
        try {
          return { answer: await ask<T>(vigie.url, path, { token: vigie.token, body, within }) };
        } catch (error) {
          if (!(error instanceof Away)) throw error;
          away = error;
        }
      }
      left.push({ to: vigie.url, says, path, ...(body instanceof Uint8Array ? { zipped: Buffer.from(body).toString("base64") } : { body }) });
      return undefined;
    },
    end() {
      if (!away) return ENDS.done;
      keep();
      told({ receipt: file, warning: away.message });
      console.log(`\n! ${away.message}\n  ${strict ? "Not said yet" : "Your release goes on. Not said yet"}: ${inWords(left)}.\n  Kept in ${bold(file)}, to send later: ${bold(`${VIGIE} deploy --receipt ${file}`)}`);
      return strict ? ENDS.away : ENDS.done;
    },
  };
}

/** Beside the receipt, and one itself: it can be sent again, once what was wrong is put right. */
const asideOf = (file: string) => (file.endsWith(".refused.json") ? file : file.replace(/(\.json)?$/, ".refused.json"));

/**
 * Sends what a receipt holds for this Vigie, in the order it was written. What arrived leaves it, and it goes with the last.
 * One that Vigie refuses is set aside with its reason, and the others go on. A token that Vigie does not know stops it: that says nothing of them.
 */
export async function sendAgain(vigie: Vigie, file: string): Promise<number> {
  if (!existsSync(file)) throw new Misused(`There is no ${file} here.`);
  const { calls } = read(file);
  const mine = calls.filter(({ to }) => to === vigie.url);
  if (!mine.length) throw new Misused(`${file} holds nothing for ${vigie.url}. It is for ${[...new Set(calls.map(({ to }) => to))].join(" and ")}.`);
  if (vigie.away) throw vigie.away;
  const aside = asideOf(file);
  const [sent, refused]: [Call[], Call[]] = [[], []];
  try {
    for (const { refused: _, ...call } of mine) {
      try {
        const answer = await ask<{ late?: number }>(vigie.url, call.path, { token: vigie.token, body: call.zipped ? new Uint8Array(Buffer.from(call.zipped, "base64")) : call.body! });
        if (answer.late) console.log(`! Version ${answer.late} of the definitions was applied after these were written, so these stay out.`);
        sent.push(call);
      } catch (error) {
        if (!(error instanceof Refused) || error.status === 401) throw error;
        refused.push({ ...call, refused: error.message });
      }
    }
  } finally {
    const left = [...calls.filter((call) => !mine.includes(call)), ...mine.slice(sent.length + refused.length)];
    if (aside === file) write(file, [...left, ...refused]);
    else {
      if (refused.length) write(aside, [...(existsSync(aside) ? read(aside).calls : []), ...refused]);
      write(file, left);
    }
    told({ sent: sent.map(({ says }) => says), refused: refused.map(({ says, refused: why }) => ({ says, why })) });
    if (sent.length) ok(`Said ${inWords(sent)}`);
    if (refused.length) bad(`Vigie refused ${[...Map.groupBy(refused, ({ refused: why }) => why)].map(([why, those]) => `${inWords(those)} (${why})`).join(", ")}. Set aside in ${aside}`);
  }
  return refused.length ? ENDS.refused : ENDS.done;
}
