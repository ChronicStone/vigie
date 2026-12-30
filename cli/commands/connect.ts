import { ENDS, isAway } from "../ending.ts";
import { plainly } from "../say.ts";

/** One thing that was checked, in the order an agent's call goes through them. */
export type Found = { good: boolean; says: string; fix?: string; /** What the command ends with because of it. */ ends?: number };
/** The first thing that is wrong decides. */
export const endOf = (found: Found[]) => found.find(({ good }) => !good)?.ends ?? ENDS.done;
type Asked = { url: string; token?: string };

const PATIENCE = 8_000;

/** Stops at the first thing that is wrong: what comes after it cannot work, and would only say so in other words. */
export async function checkConnection({ url, token }: Asked): Promise<Found[]> {
  const given = addressOf(url);
  if (!given) return [no(url ? `"${url}" is not an address.` : "No address was given.", "Use --url https://vigie.example.com, or set VIGIE_URL.", ENDS.misused)];

  const health = await get(`${given}/health`);
  if ("trouble" in health) return [health.trouble];
  // Many servers send http on to https, and a call that is sent on loses its body.
  const base = new URL(health.url).origin;
  const said = health.body as { ok?: unknown; clickhouse?: unknown } | undefined;
  if (typeof said?.clickhouse !== "boolean") return [yes(`${base} answers`), no("What answers there is not Vigie.", "Check the address. It is the one you open in a browser, without /mcp.", ENDS.away)];
  const reached: Found[] = [yes(`Vigie answers at ${base}`), ...(said.ok ? [] : [no("Vigie runs, and cannot reach its own database.", "Nothing can be read until ClickHouse is back. This is on the server, not on your side.", ENDS.away)])];

  const listed = await rpc(base, token, "tools/list");
  if ("trouble" in listed) return [...reached, listed.trouble];
  if (listed.status === 401) return [...reached, token ? no("The token is not good: it was revoked, it expired, or it is for something else.", "Make a new one in Settings, or let your agent sign in: it needs no token.") : no("Vigie asks who you are, and no token was given.", "Use --token or VIGIE_TOKEN. An agent that can open a browser signs in by itself, without one.", ENDS.misused)];
  if (listed.status === 403) return [...reached, no((listed.body as { error?: string } | undefined)?.error ?? "Vigie refuses agents.", "Whoever runs the server can open it.")];
  const tools = (listed.body as { result?: { tools?: { name: string }[] } } | undefined)?.result?.tools;
  if (!tools) return [...reached, no(`Vigie answered ${listed.status} and no list of tools.`, "Something between you and Vigie may change the answers, such as a proxy.", isAway(listed.status) ? ENDS.away : ENDS.refused)];

  const known = [...reached, yes(token ? "The token is good" : "No token is needed here")];
  if (!tools.length) return [...known, no("You may read nothing here.", "Ask an owner of this Vigie to give you access to a project.")];
  return [...known, await access(base, token)];
}

/** What the token may really do, read with the call an agent makes. */
async function access(base: string, token: string | undefined): Promise<Found> {
  const answer = await rpc(base, token, "tools/call", { name: "run_tool", arguments: { name: "whoami" } });
  if ("trouble" in answer) return answer.trouble;
  const { data, error } = plainly<{ data?: { name: string; project: string; environment: string; may: string[] }; error?: { says: string; fix?: string } }>((answer.body as { result?: { content?: { text: string }[] } } | undefined)?.result?.content?.[0]?.text ?? "{}");
  if (!data) return no(error?.says ?? "Vigie did not say what you may do.", error?.fix);
  return yes(`${data.name} may read ${data.project}, ${data.environment} first. Rights: ${data.may.join(", ")}`);
}

const yes = (says: string): Found => ({ good: true, says });
const no = (says: string, fix?: string, ends: number = ENDS.refused): Found => ({ good: false, says, fix, ends });

/** People paste the address of a page, or the one with /mcp. */
function addressOf(text: string) {
  try {
    const { protocol, origin } = new URL(/^https?:\/\//.test(text) ? text : `${/^(localhost|127\.)/.test(text) ? "http" : "https"}://${text}`);
    return text && protocol.startsWith("http") ? origin : undefined;
  } catch {
    return undefined;
  }
}

type Answer = { status: number; url: string; body: unknown } | { trouble: Found };

async function get(url: string, init?: RequestInit): Promise<Answer> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(PATIENCE) });
    return { status: response.status, url: response.url, body: await response.text().then(plainly<unknown>).catch(() => undefined) };
  } catch (error) {
    return { trouble: { ...network(error as Failed, new URL(url)), ends: ENDS.away } };
  }
}

const rpc = (base: string, token: string | undefined, method: string, params: object = {}) =>
  get(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });

type Failed = { name: string; message: string; code?: string; cause?: { code?: string } };
function network({ name, code: own = "", message, cause }: Failed, { host, hostname, protocol }: URL): Found {
  // Bun says it on the error, and Node on what caused it.
  const code = cause?.code ?? own;
  const why = `${code} ${message}`;
  if (name === "TimeoutError") return no(`${host} did not answer in ${PATIENCE / 1000} seconds.`, "A firewall or a VPN may be in the way.");
  if (/ENOTFOUND|DNS|FailedToOpenSocket/i.test(why)) return no(`No machine could be reached under the name ${hostname}.`, "Check the spelling, and that you are on the right network or VPN.");
  if (/CERT|SSL|TLS/i.test(why)) return no(`The certificate of ${hostname} is not accepted (${code || message}).`, "Whoever runs the server has to renew it, or your machine has to trust it.");
  if (/refused/i.test(why)) return no(`${hostname} is there, and nothing listens on port ${new URL(`${protocol}//${host}`).port || (protocol === "https:" ? 443 : 80)}.`, "Vigie may be stopped, or on another port.");
  return no(`${host} could not be reached (${code || message}).`);
}
