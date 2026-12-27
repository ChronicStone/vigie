import { createPublicKey, verify, type KeyObject } from "node:crypto";
import { collect } from "./collected.ts";
import { type CallAnswer, type CallJson, type Problem } from "./json/index.ts";
import { say } from "./say.ts";
import { wantedOf, type Wanted } from "./send.ts";

export { NOTHING, pick, refusedBy, type Wanted } from "./send.ts";
export { deepStacks, inOwnFiles, readOwnFiles, stacksInOwnFiles } from "./files.ts";
export { BESIDE, followImports, type Instrumentation, lettingThrough, stopFollowing } from "./beside.ts";
export { giveWay, isFollowed, isOurs, weFollow } from "./place.ts";
export { KIND } from "./things.ts";
export { acted, delivered, ranOut, received, standsLike, switched, TURN, type Turn, type Turned, type ClockNow, type DeliveryNow, type InboxNow, type KindNow, type SwitchNow } from "./outbox.ts";
export { actFor, canPress, PRESS, type Press, type PressAct, type Pressed, type Presses } from "./press.ts";
export { briefly, quietly, unseen, writeBigints } from "./quietly.ts";
export { secretAddresses } from "./addresses.ts";
export { hideInSpan, hideValues, withoutValues } from "./queries.ts";
export { batchOptions, followErrors } from "./refusals.ts";
export { carrier, closed, connectApp, type Emit, opened } from "./adapter.ts";
export { exportInParts, sendInParts } from "./in-parts.ts";
export { type Started } from "./start.ts";

/** A call is refused once it is older than this, and so is one that comes twice. */
export const CALL_LASTS = 60_000;
/** Where the adapters answer, under the app's own address. */
export const CALL_PATH = "/_vigie";
/** A type of its own, so that no body parser of the app reads it first: the signature is over the text as it was sent. */
export const CALL_TYPE = "application/vnd.vigie";
export const SIGNATURE = "x-vigie-signature";

/** The three environments Vigie knows, from whatever an app calls its own. The server's list must be this one. */
export const environmentCode = (name: string) => ({ pro: "PRD", prd: "PRD", sta: "STG", stg: "STG", tes: "STG", uat: "STG", pre: "STG", dev: "DEV", loc: "DEV" })[name.toLowerCase().slice(0, 3)] ?? name;

export type Answers = {
  /** The public key of your Vigie, which `vigie apply` prints. Without one, nothing is ever answered. */
  key: string | undefined;
  /** As your telemetry says it: "production", "staging", "development". */
  environment: string;
  /** Reads your definitions: `() => import("#vigie")`. What they define is live, exported or not. Read at the first call. */
  definitions?: () => unknown;
  /** What the adapter does by itself, by the name of the call. The app has allowed each one. */
  own?: Readonly<Record<string, (input: CallJson["input"], asker: CallJson["asker"]) => Promise<unknown>>>;
  /** Milliseconds one call may take. Ten seconds, unless you say. */
  patience?: number;
  now?: () => number;
};
type Answered = { status: number; body: CallAnswer };

/** What an adapter reads of your definitions when the app starts: which values are worth sending, and what cannot work. */
export async function reading(definitions: NonNullable<Answers["definitions"]>): Promise<{ wanted: Wanted; problems: Problem[] }> {
  await definitions();
  const { app, fields, problems } = collect();
  return { wanted: wantedOf(app, fields), problems: problems.map(({ at, says, fix }) => ({ at, says, fix })) };
}

/**
 * Answers Vigie, inside your app. Only a call that carries the signature of your own Vigie is read, and all it can name is
 * a `load` or a button of your definitions, or something the adapter does and the app allows.
 */
export function answering({ key, environment, definitions = () => [], own = {}, patience = 10_000, now = Date.now }: Answers) {
  const trusted = key ? keyOf(key) : undefined;
  const heard = new Map<string, number>();
  let code: Promise<ReadonlyMap<string, Function>> | undefined;
  const refuse = (status: number, says: string): Answered => ({ status, body: { ok: false, says } });

  return async (body: string, signature: string | null | undefined): Promise<Answered> => {
    if (!trusted) return refuse(404, "This app does not answer Vigie.");
    if (!signature || !isFrom(trusted, body, signature)) return refuse(401, "This does not come from your Vigie. Is the key the one it prints?");
    const call = JSON.parse(body) as CallJson;
    const age = now() - call.at;
    if (Math.abs(age) > CALL_LASTS) return refuse(401, `This call is ${Math.round(Math.abs(age) / 1000)} s ${age > 0 ? "old" : "ahead"}. Calls last ${CALL_LASTS / 1000} s, so check the clocks of both machines.`);
    for (const [nonce, at] of heard) if (now() - at > 2 * CALL_LASTS) heard.delete(nonce);
    if (heard.has(call.nonce)) return refuse(409, "This call was already answered.");
    heard.set(call.nonce, now());
    if (call.environment !== environmentCode(environment)) return refuse(403, `This app is ${environment}, and the call is for ${call.environment}.`);

    if (Object.hasOwn(own, call.does)) {
      try {
        return { status: 200, body: { ok: true, value: await within(patience, () => own[call.does]!(call.input, call.asker)) } };
      } catch (error) {
        return refuse(500, said(error));
      }
    }
    code ??= Promise.resolve().then(definitions).then(() => collect().code);
    // A file that could not be read is tried again at the next call.
    code.catch(() => (code = undefined));
    try {
      const run = (await code).get(call.does);
      if (!run) return refuse(404, `The definitions of this app have no ${call.does}. Is the version you applied the one that runs?`);
      return { status: 200, body: { ok: true, value: await within(patience, () => perform(run, call)) } };
    } catch (error) {
      return refuse(500, said(error));
    }
  };
}

const said = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}`.slice(0, 300) : "It failed.");

/** What Node, Express and Fastify all give: headers, and the body to read or already read. */
export type NodeRequest = AsyncIterable<Uint8Array | string> & { headers: Readonly<Record<string, string | string[] | undefined>>; body?: unknown };
const LONGEST_CALL = 256 * 1024;

/** The same, for an app that answers with Node's own request. */
export function answeringNode(answers: Answers) {
  const answer = answering(answers);
  return async (request: NodeRequest): Promise<Answered> => {
    const signature = request.headers[SIGNATURE];
    // Whoever does not even claim to be a Vigie is not worth reading.
    if (typeof signature !== "string") return answer("", null);
    const body = await textOf(request);
    return body === undefined ? { status: 413, body: { ok: false, says: "This call is too long." } } : answer(body, signature);
  };
}
async function textOf(request: NodeRequest): Promise<string | undefined> {
  // A parser that takes every type was there first. An object is written back as Vigie wrote it.
  const { body } = request;
  if (typeof body === "string") return body;
  if (body instanceof Uint8Array) return Buffer.from(body).toString();
  if (typeof body === "object" && body !== null && Object.keys(body).length) return JSON.stringify(body);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > LONGEST_CALL) return undefined;
    chunks.push(Buffer.from(chunk as string));
  }
  return Buffer.concat(chunks).toString();
}

async function perform(run: Function, { does, input, asker, environment, fields = [] }: CallJson): Promise<unknown> {
  if (does.startsWith("actions/")) {
    const said: unknown = await run(input, { actor: asker, environment });
    // What a button gives back is a sentence for whoever pressed it, never data.
    return typeof said === "string" ? said.slice(0, 300) : undefined;
  }
  if (!Array.isArray(input.ids)) return rowOf(await run(input.id, asker), fields);
  // A list asks for the names of what it shows. One that cannot be read must not cost the others theirs, nor one that takes long.
  const ids = input.ids.slice(0, MOST_IDS);
  const found: unknown[] = ids.map(() => UNREAD);
  const left = ids.entries();
  let over = false;
  await within(LIST_LASTS, () => Promise.all(Array.from({ length: 8 }, async () => {
    for (const [i, id] of left) {
      if (over) return;
      const row = await Promise.resolve().then(() => run(id, asker)).then((read) => rowOf(read, fields), () => UNREAD);
      if (!over) found[i] = row;
    }
  }))).catch(() => (over = true));
  return found;
}
/** In a list, `null` is one that does not exist, and this is one that could not be read, or not in time. Vigie asks again. */
export const UNREAD = false;
/** Milliseconds. Less than Vigie waits for a list, so what was read by then is not lost. */
const LIST_LASTS = 3_000;
/** How many entities one call reads. */
export const MOST_IDS = 50;
/** Only the fields that were asked for leave the app. */
const rowOf = (row: unknown, fields: readonly string[]) => row === null || row === undefined ? null : Object.fromEntries(fields.map((field) => [field, plain(field.split(".").reduce<unknown>((held, part) => (held === null || held === undefined ? undefined : (held as Record<string, unknown>)[part]), row))]));

/** What can be written as JSON, whatever library made it. */
function plain(value: unknown): unknown {
  if (typeof value === "bigint") return String(value);
  if (typeof value !== "object" || value === null) return typeof value === "function" ? undefined : value;
  if ("epochMilliseconds" in value) return new Date(Number(value.epochMilliseconds)).toISOString();
  return "toJSON" in value && typeof value.toJSON === "function" ? value.toJSON() : value;
}

function within<T>(ms: number, run: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`It took more than ${ms / 1000} s.`), { name: "Too slow" })), ms);
  });
  return Promise.race([run(), late]).finally(() => clearTimeout(timer));
}

/** A key that is none must not keep the app from starting: nobody is answered then. */
function keyOf(key: string) {
  try {
    return publicKey(key);
  } catch (error) {
    say(`This app does not answer Vigie. ${(error as Error).message}`, "error");
    return undefined;
  }
}
/** "vp_" and the 32 bytes of an Ed25519 key. */
function publicKey(key: string): KeyObject {
  const bytes = Buffer.from(key.replace(/^vp_/, ""), "base64url");
  if (!key.startsWith("vp_") || bytes.length !== 32) throw new Error('The key of a Vigie starts with "vp_". `vigie apply` prints yours.');
  return createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: bytes.toString("base64url") }, format: "jwk" });
}
function isFrom(key: KeyObject, body: string, signature: string) {
  try {
    return verify(null, Buffer.from(body), key, Buffer.from(signature, "base64url"));
  } catch {
    return false;
  }
}
