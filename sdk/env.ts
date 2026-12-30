/** What the environment of an app says to Vigie, read here for every way to start. */
import { builtin } from "./builtin.ts";

/** The first of a row that is there. `@vigiejs/web`, which has no package under it, reads the same: a full-stack app has both, and is one service. */
export const NAMES = {
  url: ["VIGIE_URL"],
  key: ["VIGIE_KEY"],
  service: ["VIGIE_SERVICE", "OTEL_SERVICE_NAME", "APP_NAME"],
  environment: ["VIGIE_ENVIRONMENT", "APP_ENV", "NODE_ENV"],
  release: ["VIGIE_RELEASE", "APP_VERSION"],
  answers: ["VIGIE_ANSWERS"],
  /** Whatever it says: the app sends its events, and no trace. */
  tracesOff: ["VIGIE_TRACES_OFF"],
} as const;
export type Said = { [name in keyof typeof NAMES]?: string };

/** What was left empty, as `VIGIE_KEY=` in a compose file, was not said. */
export function fromEnv(env: Record<string, string | undefined> = globalThis.process?.env ?? {}): Said {
  return Object.fromEntries(Object.entries(NAMES).flatMap(([name, all]) => {
    const said = all.map((one) => env[one]).find(Boolean);
    return said ? [[name, said]] : [];
  }));
}

/** The `package.json` beside the app: what it is called when nothing says it. */
export function aboutPackage(): { name?: string; version?: string } {
  try {
    const { name, version } = JSON.parse(builtin("node:fs")!.readFileSync(`${process.cwd()}/package.json`, "utf8")) as { name?: string; version?: string };
    return { name: name?.replace(/^@[^/]+\//, ""), version };
  } catch {
    return {};
  }
}

/** The `.env` beside the app, when nothing has said yet where Vigie is. */
export function readEnv() {
  // At the edge there is no file, and Next.js has read them already.
  const { process: here } = globalThis;
  try {
    const file = `${here.cwd()}/.env`;
    if (here.env.VIGIE_URL === undefined && builtin("node:fs")?.existsSync(file)) here.loadEnvFile(file);
  } catch {}
}
