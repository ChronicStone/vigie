import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { platform } from "node:os";
import { dirname } from "node:path";
import { COMMAND_LINE, COMMAND_LINE_ASKS } from "../../server/auth/command-line-name.ts";
import { VIGIE } from "../say.ts";

/** A sign-in on this machine: `vigie login` makes it, the other commands use it. One for each Vigie. */
type Login = { access: string; until: number; refresh: string };
type Logins = Record<string, Login>;

const read = (file: string): Logins => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Logins) : {});
/** Whoever reads this file is you, so only you can. */
function write(file: string, logins: Logins) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.partial`, JSON.stringify(logins, null, 2), { mode: 0o600 });
  chmodSync(`${file}.partial`, 0o600);
  renameSync(`${file}.partial`, file);
}

const STALE_MS = 30_000;
/** A renewal works once. Two commands at a time would use the same one twice, which reads as a stolen token and ends the sign-in. */
async function alone<T>(file: string, run: () => Promise<T>): Promise<T> {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const since = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      if (since && Date.now() - since > STALE_MS) rmdirSync(lock);
      else await Bun.sleep(100);
    }
  }
  try {
    return await run();
  } finally {
    rmdirSync(lock);
  }
}

type Provider = { authorize: string; token: string; resource: string };
/** Where a Vigie signs programs in, or null when it needs nobody to. */
async function providerAt(vigie: string): Promise<Provider | null> {
  const get = (path: string) =>
    fetch(new URL(path, vigie), { signal: AbortSignal.timeout(10_000) }).catch(() => {
      throw new Error(`No Vigie answers at ${vigie}.`);
    });
  const session = (await (await get("/api/session")).json().catch(() => null)) as { mode?: string } | null;
  if (!session?.mode) throw new Error(`What answers at ${vigie} is not Vigie. It is the address you open in a browser.`);
  if (session.mode === "local") return null;
  const described = await get("/.well-known/oauth-protected-resource/mcp");
  if (!described.ok) throw new Error("This Vigie signs programs in over https only. Make a token in Settings, and give it with VIGIE_TOKEN.");
  const { resource, authorization_servers } = (await described.json()) as { resource: string; authorization_servers: [string] };
  const issuer = new URL(authorization_servers[0]);
  const how = (await (await get(`/.well-known/oauth-authorization-server${issuer.pathname}`)).json()) as { authorization_endpoint: string; token_endpoint: string };
  // This one is opened on your machine, so it has to be a page.
  if (!/^https?:$/.test(new URL(how.authorization_endpoint).protocol)) throw new Error(`What answers at ${vigie} is not Vigie. It is the address you open in a browser.`);
  return { authorize: how.authorization_endpoint, token: how.token_endpoint, resource };
}

type Granted = { access_token: string; refresh_token: string; expires_in: number };
async function grant({ token, resource }: Provider, body: Record<string, string>): Promise<Login | null> {
  const response = await fetch(token, { method: "POST", body: new URLSearchParams({ client_id: COMMAND_LINE, resource, ...body }), signal: AbortSignal.timeout(20_000) });
  if (response.status >= 500) throw new Error(`Vigie answered ${response.status}. Try again in a moment.`);
  if (!response.ok) return null;
  const given = (await response.json()) as Granted;
  return { access: given.access_token, refresh: given.refresh_token, until: Date.now() + given.expires_in * 1000 };
}

const random = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const WAIT_MS = 10 * 60_000;

/** Waits on this machine for the browser to come back with a code. */
function comeBack(state: string) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname, searchParams } = new URL(request.url);
      // Another page on this machine may knock here. Only the one Vigie sent back knows this.
      if (pathname !== "/callback" || searchParams.get("state") !== state) return new Response("Not here.", { status: 404 });
      const code = searchParams.get("code");
      if (code) resolve(code);
      else reject(new Error(searchParams.get("error") === "access_denied" ? "You said no in the browser. Nothing was connected." : (searchParams.get("error_description") ?? "Vigie did not sign you in.")));
      return new Response(code ? "You are signed in. You can close this tab and go back to the terminal." : "Not signed in. You can close this tab.", { headers: { connection: "close" } });
    },
  });
  const tooLate = setTimeout(() => reject(new Error(`Nobody answered in the browser for 10 minutes. Run ${VIGIE} login again.`)), WAIT_MS);
  const answer = promise.finally(async () => {
    clearTimeout(tooLate);
    // The browser gets its page before the command goes on, or ends.
    await Promise.race([server.stop(), Bun.sleep(1000)]);
  });
  return { address: `http://127.0.0.1:${server.port}/callback`, answer };
}

function openBrowser(address: string) {
  const [program, ...args] = platform() === "darwin" ? ["open"] : platform() === "win32" ? ["rundll32", "url.dll,FileProtocolHandler"] : ["xdg-open"];
  // A machine without a browser: the address is on the screen, to open elsewhere is of no use, and saying why is not worth a crash.
  spawn(program!, [...args, address], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

export type Opening = (address: string) => void;
/** True when signed in, false when this Vigie needs no sign-in. */
export async function login(file: string, vigie: string, { open = openBrowser, says }: { open?: Opening; says: (address: string) => void }): Promise<boolean> {
  const provider = await providerAt(vigie);
  if (!provider) return false;
  const [verifier, state] = [random(), random()];
  const { address, answer } = comeBack(state);
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
  const page = `${provider.authorize}?${new URLSearchParams({ response_type: "code", client_id: COMMAND_LINE, redirect_uri: address, scope: COMMAND_LINE_ASKS.join(" "), state, code_challenge: challenge, code_challenge_method: "S256", resource: provider.resource })}`;
  says(page);
  open(page);
  const made = await grant(provider, { grant_type: "authorization_code", code: await answer, redirect_uri: address, code_verifier: verifier });
  if (!made) throw new Error(`Vigie did not accept the answer of the browser. Run ${VIGIE} login again.`);
  await alone(file, async () => write(file, { ...read(file), [vigie]: made }));
  return true;
}

/** The token of a sign-in, renewed when it is about to end. Undefined when there is none for this Vigie. */
export async function tokenFor(file: string, vigie: string): Promise<string | undefined> {
  const fresh = () => {
    const login = read(file)[vigie];
    return login && login.until > Date.now() + 30_000 ? login.access : undefined;
  };
  if (!read(file)[vigie] || fresh()) return fresh();
  return alone(file, async () => {
    const already = fresh();
    if (already) return already;
    const provider = await providerAt(vigie);
    const { [vigie]: old, ...others } = read(file);
    if (!provider || !old) return undefined;
    const login = await grant(provider, { grant_type: "refresh_token", refresh_token: old.refresh });
    write(file, login ? { ...others, [vigie]: login } : others);
    if (!login) throw new Error(`Your sign-in to ${vigie} has ended. Run ${VIGIE} login --url ${vigie}`);
    return login.access;
  });
}

/** Ends the sign-in there and here. False when there was none. */
export async function logout(file: string, vigie: string): Promise<boolean> {
  if (!read(file)[vigie]) return false;
  // Ended there already, or away for good: it is forgotten here all the same.
  const token = await tokenFor(file, vigie).catch(() => undefined);
  if (token) await fetch(new URL("/api/disconnect", vigie), { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) }).catch(() => {});
  await alone(file, async () => {
    const { [vigie]: _, ...others } = read(file);
    write(file, others);
  });
  return true;
}
