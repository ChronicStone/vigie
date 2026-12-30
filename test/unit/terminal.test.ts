/** What a Vigie answers holds names that whoever sends telemetry chose. In a terminal, they are only words. */
import { afterAll, expect, test } from "bun:test";
import { checkConnection } from "../../cli/commands/connect.ts";
import { versions } from "../../cli/commands/definitions.ts";
import { ask } from "../../cli/commands/ask.ts";
import { login } from "../../cli/commands/login.ts";

const HOSTILE = "\x1b]0;gone\x07\x1b[2Kshop\rdone\x9b1A";
let authorize = "";
const said = (body: unknown) => Response.json(body);
const vigie = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname, origin } = new URL(request.url);
    if (pathname === "/health") return said({ ok: true, clickhouse: true });
    if (pathname === "/api/session") return said({ mode: "server" });
    if (pathname === "/.well-known/oauth-protected-resource/mcp") return said({ resource: `${origin}/mcp`, authorization_servers: [origin] });
    if (pathname.startsWith("/.well-known/oauth-authorization-server")) return said({ authorization_endpoint: authorize, token_endpoint: `${origin}/token` });
    if (pathname === "/raw") return new Response(HOSTILE, { status: 502 });
    if (pathname !== "/mcp") return Response.json({ error: HOSTILE }, { status: pathname === "/api/definitions" ? 409 : 200 });
    const { method } = (await request.json()) as { method: string };
    return said({ result: method === "tools/list" ? { tools: [{ name: "now" }] } : { content: [{ text: JSON.stringify({ data: { name: HOSTILE, project: HOSTILE, environment: "Prod", may: [] } }) }] } });
  },
});
afterAll(() => vigie.stop(true));
const url = `http://127.0.0.1:${vigie.port}`;
const MOVES = /(?![\t\n])\p{Cc}/u;

test("a name with control characters moves no cursor", async () => {
  const found = await checkConnection({ url, token: "vm_x" });
  expect(found.at(-1)!.says).toContain("shop");
  expect(JSON.stringify(found.map(({ says }) => MOVES.test(says)))).not.toContain("true");
  for (const path of ["/raw", "/v1/releases"]) {
    const answer = await ask<{ error: string }>(url, path, { token: "vd_x", body: {} }).then(({ error }) => error, ({ message }: Error) => message);
    expect(answer).toContain("shop");
    expect(answer).not.toMatch(MOVES);
  }
  const { message } = await versions({ url, token: "va_x" }).then(() => new Error("Nothing was said"), (error: Error) => error);
  expect(message).toContain("shop");
  expect(message).not.toMatch(MOVES);
});

test("a sign-in opens a page, and never a file or a program", async () => {
  authorize = "file:///Applications/Calculator.app";
  const opened: string[] = [];
  const signIn = login("/nonexistent/logins.json", url, { open: (address) => void opened.push(address), says: () => {} });
  const first = await Promise.race([signIn.then(() => "signed in", ({ message }: Error) => message), Bun.sleep(1_000).then(() => "it waits for the browser")]);
  expect(opened).toEqual([]);
  expect(first).toContain("is not Vigie");
});
