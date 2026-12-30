import { createPrivateKey, createPublicKey, hkdfSync, randomUUID, sign } from "node:crypto";
import { CALL_PATH, CALL_TYPE, SIGNATURE } from "../../sdk/answering.ts";
import { type CallAnswer, type CallJson } from "../../sdk/json/index.ts";
import { labelOf } from "../access/environment-words.ts";
import { serverSecret } from "../auth/secret.ts";
import { normalizeEnvironment } from "../ingest/normalize.ts";
import { checkAddress, fetchChecked } from "../lib/checked-url.ts";
import { HttpError } from "../lib/http-error.ts";
import { authDb } from "../state/auth-db.ts";
import { definitionsOf, isPrivateUrlTrusted } from "./store.ts";

/**
 * Calls into the team's own app: read this order, press this button. Vigie signs each one with a key of its own, and the
 * app holds only the public half, so nothing an app leaks lets anyone call another.
 */
const PKCS8 = Buffer.from("302e020100300506032b657004220420", "hex");
let pair: ReturnType<typeof makePair> | undefined;
function makePair() {
  const seed = Buffer.from(hkdfSync("sha256", serverSecret(), "vigie", "calls to apps", 32));
  const secret = createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: "der", type: "pkcs8" });
  return { secret, open: `vp_${createPublicKey(secret).export({ format: "jwk" }).x!}` };
}
/** What an app is given so that it answers this Vigie, and no other. */
export const keyForApps = () => (pair ??= makePair()).open;

function rawAppAddress(project: string, environment: string): string | undefined {
  const { app = {} } = definitionsOf(project).manifest.project ?? {};
  return Object.entries(app).find(([name]) => name === environment || normalizeEnvironment(name) === environment)?.[1];
}

/** Where an app says it answers. Another machine's own address book is never one. */
export function appAddress(project: string, environment: string): string | undefined {
  const address = rawAppAddress(project, environment);
  if (!address) return undefined;
  try {
    // Only checks scheme, credentials, and metadata; callApp enforces per-project private-network trust.
    checkAddress(address, { allowPrivate: true });
  } catch {
    return undefined;
  }
  return address.replace(/\/$/, "") + CALL_PATH;
}

const MOST = 1024 * 1024;
type Call = Pick<CallJson, "does" | "input" | "asker" | "fields"> & { project: string; environment: string; /** Milliseconds. */ patience: number };

export async function callApp({ patience, ...call }: Call): Promise<unknown> {
  const { project, environment } = call;
  const raw = rawAppAddress(project, environment);
  const address = appAddress(project, environment);
  if (!raw || !address) throw new HttpError(409, `The app of ${labelOf(authDb, project, environment)} has no address. Give it with project("…", { app: { … } }).`);
  const allowPrivate = isPrivateUrlTrusted(project, raw);
  const body = JSON.stringify({ ...call, at: Date.now(), nonce: randomUUID() } satisfies CallJson);
  const signature = sign(null, Buffer.from(body), (pair ??= makePair()).secret).toString("base64url");
  const response = await fetchChecked(address, { allowPrivate, method: "POST", headers: { "content-type": CALL_TYPE, [SIGNATURE]: signature }, body, signal: AbortSignal.timeout(patience) }).catch((error: unknown) => {
    if (error instanceof HttpError) throw error;
    throw new HttpError(502, error instanceof Error && error.name === "TimeoutError" ? `Your app did not answer in ${patience / 1000} s.` : "Your app cannot be reached.");
  });
  const answer = await answerOf(response);
  if (!answer.ok) throw new HttpError(502, `Your app said: ${answer.says}`);
  return answer.value;
}

async function answerOf(response: Response): Promise<CallAnswer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MOST) return { ok: false, says: "more than 1 MB. Vigie reads less than that." };
    chunks.push(chunk);
  }
  try {
    const answer = JSON.parse(Buffer.concat(chunks).toString()) as CallAnswer;
    if (typeof answer.ok === "boolean") return answer;
  } catch {}
  return { ok: false, says: `${response.status}, and nothing Vigie understands. Does this address lead to the app, and is it turned on there?` };
}
