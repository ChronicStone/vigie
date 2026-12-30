import { PROJECT_HEADER } from "../../sdk/paths.ts";
import { Away, isAway, Misused, Refused } from "../ending.ts";
import { plain, plainly, VIGIE } from "../say.ts";

/** A Vigie somewhere, and a token that may declare releases there. */
export type Vigie = { url: string; token: string; /** It did not answer when the sign-in was to be renewed: nothing is asked of it, and all is kept. */ away?: Away };

/** From flags, or from the environment, where a token does not end up in the history of a shell. */
export function vigieFrom({ url = process.env.VIGIE_URL, token = process.env.VIGIE_DEPLOY_TOKEN }: { url?: string; token?: string }): Vigie {
  if (!url) throw new Misused("Say where Vigie is: --url https://vigie.example.com, or VIGIE_URL.");
  if (!URL.canParse(url)) throw new Misused(`"${url}" is not an address. Yours looks like https://vigie.example.com`);
  if (!token) throw new Misused("Give a deploy token in VIGIE_DEPLOY_TOKEN, or with --token. Settings creates one.");
  return { url: url.replace(/\/$/, ""), token };
}

const MINUTE = 60_000;
const reasonOf = (error: unknown, within: number) => {
  const { name, code, cause } = error as Error & { code?: string; cause?: { code?: string } };
  return name === "TimeoutError" ? (within === MINUTE ? ", in a minute" : `, in ${Math.ceil(within / 1000)} s`) : (cause?.code ?? code) ? ` (${cause?.code ?? code})` : "";
};

/** Asks Vigie. Whether nobody answered or somebody said no are two things: the first may pass, and the second will not. */
export async function ask<T>(address: string, path: string, { token, project, body, within = MINUTE }: { token?: string; project?: string; body?: object | Uint8Array<ArrayBuffer>; /** How long it may take, in ms. */ within?: number } = {}): Promise<T> {
  const silent = (error: unknown) => {
    throw new Away(`No Vigie answers at ${address}${reasonOf(error, within)}.`);
  };
  const zipped = body instanceof Uint8Array;
  const headers = { ...(token && { authorization: `Bearer ${token}` }), ...(project && { [PROJECT_HEADER]: project }), ...(body && { "content-type": "application/json" }), ...(zipped && { "content-encoding": "gzip" }) };
  const response = await fetch(address + path, { method: body ? "POST" : "GET", headers, body: body && (zipped ? body : JSON.stringify(body)), signal: AbortSignal.timeout(within) }).catch(silent);
  const text = await response.text().catch(silent);
  let said: (T & { error?: string }) | undefined;
  try {
    said = plainly<T & { error?: string }>(text);
  } catch {
    // Something in front of Vigie answered.
  }
  if (response.ok && said) return said;
  const more = text && !text.trimStart().startsWith("<") ? plain(text.slice(0, 200)) : "";
  if (isAway(response.status)) throw new Away(`Vigie does not answer at ${address}: ${[response.status, said?.error ?? more].filter(Boolean).join(", ")}.`);
  if (response.status === 401) throw new Refused(token ? "Vigie does not know this token. Was it revoked?" : `Vigie asks who you are. Use ${VIGIE} login, or --token, or VIGIE_TOKEN.`, 401);
  throw new Refused(said?.error ?? `${address} answered ${response.status}, and nothing Vigie would say. Is it the address you open in a browser?${more ? ` It said: ${more}` : ""}`, response.status);
}
