import { builtin } from "./builtin.ts";

/** The `.env` beside the app, when nothing has said yet where Vigie is. */
export function readEnv() {
  // At the edge there is no file, and Next.js has read them already.
  const { process: here } = globalThis;
  try {
    const file = `${here.cwd()}/.env`;
    if (here.env.VIGIE_URL === undefined && builtin("node:fs")?.existsSync(file)) here.loadEnvFile(file);
  } catch {}
}
