/** What every installer does with a Vigie: finds it, asks it for a key, and proves that it hears the app. For a terminal, never for an app that runs. */
import { spawn } from "node:child_process";

export type Found = { url: string; mode: "local" | "server" };

const trim = (url: string) => url.replace(/\/$/, "");

/** Null when nothing there says it is a Vigie. */
export async function vigieAt(url: string): Promise<Found | null> {
  try {
    const response = await fetch(`${trim(url)}/health`, { signal: AbortSignal.timeout(1500) });
    const { mode } = (await response.json()) as { mode?: string };
    return mode ? { url: trim(url), mode: mode === "server" ? "server" : "local" } : null;
  } catch {
    return null;
  }
}

/** `vigie` on this machine takes the first free port from 5310. */
export async function vigieHere(): Promise<Found | null> {
  const found = await Promise.all(Array.from({ length: 6 }, (_, index) => vigieAt(`http://localhost:${5310 + index}`)));
  return found.find(Boolean) ?? null;
}

/** The address someone gave, which counts as a server while nothing answers there. */
export const vigieGiven = async (url: string): Promise<Found> => (await vigieAt(url)) ?? { url: trim(url), mode: "server" };

/** Only in a terminal someone is looking at: never in CI, in a pipe or over SSH. */
export function openBrowser(url: string) {
  if (!process.stdout.isTTY || process.env.CI || process.env.SSH_CONNECTION) return;
  const [program, ...args] = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try {
    spawn(program!, args, { stdio: "ignore", detached: true }).on("error", () => {}).unref();
  } catch {}
}

/** Where what the app sends is seen, as it comes: who opens it waits for the first line. A key goes with one environment, which the page has to show. */
export const logsOf = ({ url }: Found, environment?: string) => `${url}/logs?live=true${environment ? `&env=${encodeURIComponent(environment)}` : ""}`;

/** The keys that one yes gives: one for the servers, and one for each app that people open in a browser. An older Vigie gives none of those. */
export type Allowed = { key: string; pages: Record<string, string>; environment?: string; /** To ask whether the app was heard. */ secret?: string };
/** A Vigie on a server hands out keys once someone who is signed in there allows this app. Null when it cannot be asked. */
export async function askForKey({ url: vigie }: Found, service: string, says: (asked: { code: string; url: string }) => void, wants: { pages?: readonly string[]; server?: boolean } = {}): Promise<Allowed | null> {
  const start = await fetch(`${vigie}/api/link`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ service, ...wants }) }).catch(() => null);
  if (!start?.ok) return null;
  const { code, url, secret, expiresIn } = (await start.json()) as { code: string; url: string; secret: string; expiresIn: number };
  says({ code, url });
  openBrowser(url);
  const until = Date.now() + expiresIn * 1000;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const poll = await fetch(`${vigie}/api/link/${secret}`).catch(() => null);
    if (!poll?.ok) continue;
    const { status, key = "", pages = {}, environment } = (await poll.json()) as { status: string } & Partial<Allowed>;
    if (status === "approved") return { key, pages, environment, secret };
    if (status === "denied") throw new Error("Someone refused this app in Vigie. Nothing was changed there.");
    if (status === "expired") break;
  }
  throw new Error("Nobody allowed the app in time. Run the command again.");
}

/** Those that bring the SDK of OpenTelemetry, by name or inside. */
export const BRINGS_OTEL = /^(?:@opentelemetry\/(?:sdk-node|sdk-trace-node|sdk-trace-base|sdk-trace)|@adonisjs\/otel|@vercel\/otel|nestjs-otel|@azure\/monitor-opentelemetry|logfire|@pydantic\/logfire-node)$/;
/** Those that are one, set by variables alone. */
export const SET_BY_VARIABLES = /^(?:@elastic\/opentelemetry-node|@honeycombio\/opentelemetry-node|@splunk\/otel|@opentelemetry\/auto-instrumentations-node)$/;
/** They follow an app in a way of their own, and take no place that OpenTelemetry needs. */
export const AGENTS: Readonly<Record<string, string>> = { "dd-trace": "Datadog", newrelic: "New Relic", "elastic-apm-node": "Elastic APM" };
/** On a server. The others are of a page, or of a build. */
export const SENTRY = /^@sentry\/(?!(?:cli|browser|react|vue|svelte|solid|angular|core|vite-plugin|webpack-plugin|rollup-plugin|esbuild-plugin)$|bundler)/;
/** The versions of Sentry with OpenTelemetry inside. Since 11 it follows an app without, except in Next.js and SvelteKit. */
export const SENTRY_WITH_OTEL = [8, 9, 10];
/** What watches a server already, by what it depends on. Its start is not touched then: two that follow one app have to be told of each other. */
export const watcherIn = (dependencies: Readonly<Record<string, string>> = {}) =>
  Object.keys(dependencies).find((name) => BRINGS_OTEL.test(name) || SET_BY_VARIABLES.test(name) || SENTRY.test(name) || Object.hasOwn(AGENTS, name));

/** One line, sent by the installer: it proves the address and the key, and not that the app sends. Answers with what went wrong, if anything did. */
export async function sayHello({ url }: Found, key: string, service: string): Promise<string | null> {
  const text = (name: string, stringValue: string) => ({ key: name, value: { stringValue } });
  const body = {
    resourceLogs: [{
      resource: { attributes: [text("service.name", service), text("deployment.environment", "development")] },
      scopeLogs: [{ logRecords: [{ timeUnixNano: `${Date.now()}000000`, severityText: "info", body: { stringValue: `The key of ${service} works` }, attributes: [text("vigie.setup", "true")] }] }],
    }],
  };
  const answer = await fetch(`${url}/otlp/v1/logs`, { method: "POST", headers: { "content-type": "application/json", ...(key && { authorization: `Bearer ${key}` }) }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (answer?.ok) return null;
  return answer?.status === 401 ? "Vigie refused the ingest key." : answer ? `Vigie answered ${answer.status}.` : `Vigie did not answer at ${url}.`;
}

/**
 * Waits until Vigie has a request of this app, and gives it, with what the app calls itself. Nothing else proves that the app sends. Undefined when
 * nobody can say: the key came from elsewhere, Vigie is older, or it was too long.
 */
export async function firstRequest({ url, mode }: Found, service: string, { secret, since = Date.now(), most = 30 * 60_000 }: { secret?: string; since?: number; most?: number }): Promise<{ service: string; name: string } | undefined> {
  if (!secret && mode === "server") return undefined;
  const asked = secret ? `${url}/api/link/${secret}/heard?service=${encodeURIComponent(service)}` : `${url}/api/heard?service=${encodeURIComponent(service)}&since=${since}`;
  for (const until = Date.now() + most; Date.now() < until; await new Promise((resolve) => setTimeout(resolve, 2_000))) {
    const answer = await fetch(asked, { signal: AbortSignal.timeout(5_000) }).catch(() => null);
    // Away for a moment, while it restarts.
    if (!answer || answer.status > 499) continue;
    const said = (await answer.json().catch(() => null)) as { request?: { service?: string; name: string } | null } | null;
    if (!answer.ok || !said || !("request" in said)) return undefined;
    if (said.request) return { service, ...said.request };
  }
  return undefined;
}

/** For a file that is in git, such as `.env.example`: a name that is not there, with nothing beside it. What someone wrote stays. */
export const nameEnv = (source: string, ...keys: readonly string[]) => keys.reduce((text, key) => (new RegExp(`^\\s*(?:export\\s+)?${key}=`, "m").test(text) ? text : setEnv(text, key, "")), source);

const lineOf = (key: string) => new RegExp(`^${key}=.*$`, "m");
const lineIn = (source: string, key: string) => lineOf(key).exec(source)?.[0];
/** Those of these that say something else in a `.env` now. */
export const replacedIn = (source: string, values: Readonly<Record<string, string>>) => Object.entries(values).flatMap(([key, value]) => ([undefined, `${key}=`, `${key}=${value}`].includes(lineIn(source, key)?.trim()) ? [] : [key]));
/** Sets one KEY=value line of a .env file. What it said before stays above it as a comment: a key is shown once, and it may be of another Vigie. */
export function setEnv(source: string, key: string, value: string) {
  const [line, old] = [`${key}=${value}`, lineIn(source, key)];
  if (old === undefined) return `${source}${source && !source.endsWith("\n") ? "\n" : ""}${line}\n`;
  const kept = replacedIn(source, { [key]: value }).length && !source.split("\n").includes(`# ${old}`) ? `# ${old}\n` : "";
  return source.replace(lineOf(key), () => kept + line);
}
