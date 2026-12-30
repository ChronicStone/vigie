import { ask } from "./send.ts";

const PATIENCE = 2_000;
const FRAME = /(?:^|\n)(?:[ \t]*at (?:[^\n(]*\()?|[^\n@]*@)(https?:\/\/[^\s/()]+)/;
const isLocal = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]" || /\.(?:localhost|local|test)$/.test(host);

/**
 * While one writes an app, Vite changes each file before the browser runs it, and knows which line each was. It is asked
 * where the stack comes from: the page itself may be from another server, on the same machine.
 */
export const askVite = (path: string) => async (stack: string) => {
  const site = FRAME.exec(stack)?.[1];
  if (!site) return stack;
  const host = new URL(site).hostname;
  if (site !== location.origin && !(isLocal(location.hostname) && isLocal(host))) return stack;
  const answer = await ask(site + path, { method: "POST", body: stack, signal: AbortSignal.timeout(PATIENCE) });
  return answer.ok ? answer.text() : stack;
};
