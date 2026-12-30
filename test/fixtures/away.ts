/** A Vigie that is away, in the two ways that it can be, and how long an app takes to end then. */
import { createServer } from "node:net";

/** Nobody listens there. */
const REFUSED = "http://127.0.0.1:9";
/** Takes the connection and never says a word. */
export async function deafServer() {
  const server = createServer(() => {}).listen(0, "127.0.0.1");
  await new Promise((open) => server.once("listening", open));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, stop: () => void server.close() };
}
/** Runs it, and says how long it took from the moment it printed `TOLD`. */
export async function ending(command: string[], url: string, { cwd, env }: { cwd: string; env?: Record<string, string> }) {
  const run = Bun.spawn(command, { cwd, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_SERVICE: "shop", VIGIE_URL: url, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const wrong = new Response(run.stderr).text();
  let [out, told] = ["", 0];
  for await (const part of run.stdout) {
    out += Buffer.from(part);
    if (!told && out.includes("TOLD")) told = performance.now();
  }
  await run.exited;
  if (!told) throw new Error((await wrong) || out);
  return { out, ms: performance.now() - told, code: run.exitCode, signal: run.signalCode };
}
/** Both at once: neither has anything to do. */
export async function endingAlone(command: string[], how: { cwd: string; env?: Record<string, string> }) {
  const deaf = await deafServer();
  try {
    const [refused, unheard] = await Promise.all([ending(command, REFUSED, how), ending(command, deaf.url, how)]);
    return { refused, unheard };
  } finally {
    deaf.stop();
  }
}
