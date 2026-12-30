import { plainly, VIGIE } from "../say.ts";

/** What an agent is told when it connects. It asks who you are, so a stranger does not learn it. */
export async function versionOfServer({ url, token }: { url: string; token?: string }): Promise<string | { why: string }> {
  try {
    const answer = await fetch(new URL("/mcp", url), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token && { authorization: `Bearer ${token}` }) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }), signal: AbortSignal.timeout(8_000) });
    if (answer.status === 401) return { why: `It says its version to who is signed in: ${VIGIE} login --url ${url}` };
    const version = plainly<{ result?: { serverInfo?: { version?: string } } }>(await answer.text()).result?.serverInfo?.version;
    return version ?? { why: "What answers there did not say its version." };
  } catch {
    return { why: "It does not answer." };
  }
}
