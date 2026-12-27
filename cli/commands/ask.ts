import { plain, plainly } from "../say.ts";

/** A Vigie somewhere, and a token that may declare releases there. */
export type Vigie = { url: string; token: string };

/** From flags, or from the environment, where a token does not end up in the history of a shell. */
export function vigieFrom({ url = process.env.VIGIE_URL, token = process.env.VIGIE_DEPLOY_TOKEN }: Partial<Vigie>): Vigie {
  if (!url) throw new Error("Say where Vigie is: --url https://vigie.example.com, or VIGIE_URL.");
  if (!token) throw new Error("Give a deploy token in VIGIE_DEPLOY_TOKEN, or with --token. Settings creates one.");
  return { url: url.replace(/\/$/, ""), token };
}

export async function tell<T>({ url, token }: Vigie, path: string, body: object | Uint8Array<ArrayBuffer>): Promise<T> {
  const zipped = body instanceof Uint8Array;
  const headers = { "content-type": "application/json", authorization: `Bearer ${token}`, ...(zipped && { "content-encoding": "gzip" }) };
  const response = await fetch(`${url}${path}`, { method: "POST", headers, body: zipped ? body : JSON.stringify(body), signal: AbortSignal.timeout(60_000) }).catch((error: unknown) => {
    throw new Error(`Vigie does not answer at ${url}: ${error instanceof Error ? error.message : error}`);
  });
  const text = await response.text();
  if (response.ok) return plainly<T>(text);
  let says = plain(text.slice(0, 300));
  try {
    says = plainly<{ error?: string }>(text).error ?? says;
  } catch {
    // Something in front of Vigie answered.
  }
  throw new Error(`Vigie answered ${response.status}: ${says}`);
}
