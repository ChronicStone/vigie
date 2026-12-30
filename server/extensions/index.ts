import { readdirSync, readFileSync, statSync, watch } from "node:fs";
import { type Marks, marksOf } from "../definitions/files.ts";
import { explained, namesHere } from "../definitions/known.ts";
import { join, relative } from "node:path";
import { config } from "../config.ts";
import { FOUND, ownWhy } from "../ingest/why.ts";
import { type Masking, redactMap } from "../lib/redact.ts";
import * as sdk from "../../sdk/index.ts";
import * as v1 from "../../sdk/v1.ts";
import { eventView, type ChannelDefinition, type EnricherDefinition, type HealthRuleDefinition, type IdentityDefinition, type RedactorDefinition, type ViewDefinition, type AlertDefinition, type MonitorDefinition, type StatusPageDefinition, type Catalog, type Dashboard, type ErrorRenderer, type LogRenderer, type Page, type Process, type Tool, type View } from "../../sdk/v1.ts";

/**
 * Definitions can live anywhere, often in the app's own repo, where no Vigie package resolves. Every name the SDK has had
 * answers with the SDK this server runs on: from source and from the compiled binary, whose own files code on disk cannot
 * import. It wins over a copy installed next to the definitions, so both sides always speak the same version.
 */
const SDK_NAMES = ["@vigiejs/sdk/v1", "@vigiejs/sdk", "@vigie/sdk", "vigie/sdk", "vigie", "@sdk"];
Bun.plugin({
  name: "vigie-sdk",
  setup(build) {
    // These files are of the first version, and import it by any of its names. One of them is that of the SDK of today.
    for (const name of SDK_NAMES) build.module(name, () => ({ exports: { ...sdk, ...v1 }, loader: "object" }));
  },
});

type Loaded = { file: string; kind: string; label: string; ok: boolean; error?: string };

export const registry = {
  renderers: [] as (LogRenderer & { file: string })[],
  errorRenderers: [] as ErrorRenderer[],
  pages: [] as (Page & { file: string })[],
  processes: [] as (Process & { file: string })[],
  alerts: [] as (AlertDefinition & { file: string })[],
  monitors: [] as (MonitorDefinition & { file: string })[],
  statusPages: [] as (StatusPageDefinition & { file: string })[],
  dashboards: [] as (Dashboard & { file: string })[],
  tools: [] as (Tool & { file: string })[],
  views: [] as (ViewDefinition & { file: string })[],
  channels: [] as (ChannelDefinition & { file: string })[],
  enrichers: [] as (EnricherDefinition & { file: string })[],
  redactors: [] as (RedactorDefinition & { file: string })[],
  healthRules: [] as (HealthRuleDefinition & { file: string })[],
  identities: [] as (IdentityDefinition & { file: string })[],
  catalog: { kind: "catalog", providers: {}, tasks: {}, retryLadder: [], slos: [], rules: [] } as Catalog,
  loaded: [] as Loaded[],
  /** What each file said when it was loaded. */
  files: {} as Marks,
  version: 0,
  reloadMs: 0,
};

function walk(dir: string, out: string[] = []) {
  try {
    // A folder has no order of its own on Linux, and of two definitions with one name the last wins.
    for (const name of readdirSync(dir).toSorted()) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path, out);
      else if (/\.(ts|tsx|js)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
    }
  } catch {}
  return out;
}

const KIND_LABEL: Record<string, string> = { view: "Saved view", channel: "Channel", enricher: "Enricher", redactor: "Redactor", healthRule: "Health check", identity: "Identity",  renderer: "Log renderer", errorRenderer: "Error renderer", page: "Page", process: "Flow", alert: "Alert", monitor: "Alert on an address", statusPage: "Status page", dashboard: "Dashboard", tool: "MCP tool", catalog: "Catalogue" };
const MANY: Record<string, string> = { monitor: "alerts on addresses" };

/** Told after each load, with what the files that failed say. The masking rules live there, since a broken file must not end them. */
export const whenLoaded = new Set<(loaded: typeof registry, failed: { file: string; text: string }[]) => void>();
const textOf = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

/** The names of hosts: those of the project that is being read, over those of the files. */
function named(catalog: Catalog): Catalog {
  const written = catalog.providers;
  let [names, all] = [{}, written];
  const providers = () => {
    const here = namesHere();
    if (here !== names) [names, all] = [here, { ...written, ...here }];
    return all;
  };
  return Object.defineProperty(catalog, "providers", { enumerable: true, configurable: true, get: providers });
}

/** Loads every definition. One broken file never takes the others down: its error is shown on Settings, Extensions. */
export async function loadExtensions() {
  const started = performance.now();
  const next: typeof registry = { ...registry, renderers: [], errorRenderers: [], pages: [], processes: [], alerts: [], monitors: [], statusPages: [], dashboards: [], views: [], channels: [], enrichers: [], redactors: [], healthRules: [], identities: [], tools: [], loaded: [], catalog: { kind: "catalog", providers: {}, tasks: {}, retryLadder: [], slos: [], rules: [] } };
  const stamp = Date.now();
  next.files = marksOf(config.definitionsDir);
  for (const path of walk(config.definitionsDir).sort()) {
    const file = relative(config.definitionsDir, path);
    try {
      const module = await import(`${path}?v=${stamp}`);
      const items = Object.values(module).flat().filter((v: any) => v && typeof v === "object" && "kind" in v) as any[];
      if (!items.length) {
        // A file that exports something else is a helper the definitions share.
        if (Object.keys(module).length) {
          next.loaded.push({ file, ok: true, kind: "helper", label: "Helper" });
          continue;
        }
        throw new Error("This file exports nothing. Export a definition, for example `export const x = defineLogRenderer({…})`.");
      }
      const counts = new Map<string, number>();
      for (const item of items) {
        counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
        const tagged = { ...item, file };
        if (item.kind === "renderer") next.renderers.push(tagged);
        else if (item.kind === "errorRenderer") next.errorRenderers.push(tagged);
        else if (item.kind === "page") next.pages.push(tagged);
        else if (item.kind === "process") next.processes.push(tagged);
        else if (item.kind === "alert") next.alerts.push(tagged);
        else if (item.kind === "monitor") next.monitors.push(tagged);
        else if (item.kind === "statusPage") next.statusPages.push(tagged);
        else if (item.kind === "dashboard") next.dashboards.push(tagged);
        else if (item.kind === "tool") next.tools.push(tagged);
        else if (item.kind === "view") next.views.push(tagged);
        else if (item.kind === "channel") next.channels.push(tagged);
        else if (item.kind === "enricher") next.enrichers.push(tagged);
        else if (item.kind === "redactor") next.redactors.push(tagged);
        else if (item.kind === "healthRule") next.healthRules.push(tagged);
        else if (item.kind === "identity") next.identities.push(tagged);
        else if (item.kind === "catalog") {
          Object.assign(next.catalog.providers, item.providers);
          Object.assign(next.catalog.tasks, item.tasks);
          next.catalog.retryLadder = item.retryLadder ?? next.catalog.retryLadder;
          next.catalog.slos = [...(next.catalog.slos ?? []), ...(item.slos ?? [])];
          next.catalog.rules = [...(next.catalog.rules ?? []), ...(item.rules ?? [])];
          next.catalog.lateAfterSeconds = item.lateAfterSeconds ?? next.catalog.lateAfterSeconds;
        }
      }
      next.loaded.push({ file, ok: true, kind: items[0].kind, label: [...counts].map(([k, n]) => (n > 1 ? `${n} ${MANY[k] ?? `${KIND_LABEL[k]?.toLowerCase().replace(/s$/, "se")}s`}` : KIND_LABEL[k])).join(", ") });
    } catch (error) {
      next.loaded.push({ file, ok: false, kind: "error", label: "Failed", error: error instanceof Error ? error.message.split("\n")[0] : String(error) });
    }
  }
  // One owner per namespace: the first file wins, the second is reported.
  const owners = new Map<string, string>();
  next.renderers = next.renderers.filter((r) => {
    const owner = owners.get(r.match);
    if (owner && !r.when) {
      const entry = next.loaded.find((l) => l.file === r.file);
      if (entry) Object.assign(entry, { ok: false, error: `${r.match} is already claimed by ${owner}` });
      return false;
    }
    owners.set(r.match, r.file);
    return true;
  });
  next.catalog = named(next.catalog);
  next.version = registry.version + 1;
  next.reloadMs = Math.round(performance.now() - started);
  Object.assign(registry, next);
  const failed = next.loaded.filter(({ kind }) => kind === "error").map(({ file }) => ({ file, text: textOf(join(config.definitionsDir, file)) }));
  for (const tell of whenLoaded) tell(registry, failed);
  return registry;
}

let timer: Timer | undefined;
export function watchExtensions() {
  if (config.mode !== "local") return;
  try {
    watch(config.definitionsDir, { recursive: true }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => void loadExtensions().then(() => console.log(`Definitions reloaded in ${registry.reloadMs} ms`), (error: unknown) => console.error("The definitions could not be read again:", error)), 120);
    });
  } catch {}
}

const prefixOf = (match: string) => match.replace(/\*$/, "");
/** Whether the app says otherwise now how these fields are read, with `defineLogRenderer`: then this is not drawn beside it. */
type SaysNow = (prefix: string) => boolean;
const drawnOf = (says: SaysNow) => registry.renderers.filter(({ match }) => !says(match.replace(/\.?\*$/, "")));

/** Runs renderers on one event, and reports which fields they claimed, so nothing is ever hidden. */
export function renderEvent(attrs: Record<string, string>, says: SaysNow = () => false) {
  const e = eventView(attrs);
  const sections: { title: string; source: string; children: View[] }[] = [];
  const claimed = new Set<string>();
  for (const renderer of drawnOf(says)) {
    const prefix = prefixOf(renderer.match);
    const keys = e.keys(prefix);
    if (!keys.length) continue;
    try {
      if (renderer.when && !renderer.when(e)) continue;
      sections.push({ title: renderer.title, source: renderer.file, children: renderer.render(e).filter((v) => v !== null && v !== undefined && v !== false) });
      for (const key of keys) claimed.add(key);
    } catch (error) {
      sections.push({ title: renderer.title, source: renderer.file, children: [{ t: "callout", tone: "error", text: `This renderer threw: ${String(error)}` }] });
    }
  }
  const rest = Object.keys(attrs).filter((key) => !claimed.has(key) && !["why", "fix", "link", "vigie.fingerprint", FOUND].includes(key) && !key.startsWith("error."));
  return { sections, rest, error: explainError(attrs) };
}

export function explainError(attrs: Record<string, string>) {
  const name = attrs["error.name"] ?? attrs["error.type"] ?? "";
  const message = attrs["error.message"] ?? "";
  const code = attrs["taskOutcome.code"] ?? attrs.reason ?? attrs["error.code"] ?? "";
  // What the team wrote in its definitions says more than the error does of itself.
  const said = explained(attrs);
  let why = said.why || (ownWhy(attrs) || (attrs["error.why"] ?? ""));
  let fix = said.fix || (attrs.fix ?? attrs["error.fix"] ?? "");
  let href = attrs.link ?? attrs["error.link"] ?? "";
  if ((!why || !fix) && (name || code)) {
    const error = { name, message, code, attr: (key: string) => attrs[key] ?? "" };
    for (const renderer of registry.errorRenderers) {
      try {
        if (!renderer.match(error)) continue;
        why ||= renderer.why?.(error) ?? "";
        fix ||= renderer.fix?.(error) ?? "";
        href ||= renderer.link?.(error) ?? "";
        break;
      } catch {}
    }
  }
  if (!why && !fix && !message && !name) return null;
  return { name, code, message, stack: attrs["error.stack"] ?? attrs["exception.stacktrace"] ?? "", why, fix, link: href };
}

export function rowPhrases(attrs: Record<string, string>, says: SaysNow = () => false) {
  const e = eventView(attrs);
  const out: string[] = [];
  for (const renderer of drawnOf(says)) {
    if (!renderer.row || !e.keys(prefixOf(renderer.match)).length) continue;
    try {
      const phrase = renderer.row(e);
      if (phrase) out.push(phrase);
    } catch {}
  }
  return out;
}

export function eventAsText(attrs: Record<string, string>, says: SaysNow = () => false) {
  const e = eventView(attrs);
  const out: string[] = [];
  for (const renderer of drawnOf(says)) {
    if (!renderer.text || !e.keys(prefixOf(renderer.match)).length) continue;
    try {
      out.push(renderer.text(e));
    } catch {}
  }
  return out.join("\n");
}

/** Runs code enrichers on one row's attributes at ingest. What they add is masked like the rest. A broken enricher never loses data. */
export function enrich(attributes: Record<string, string>, signal: "logs" | "spans", masking: Masking) {
  for (const enricher of registry.enrichers) {
    if (enricher.signal && enricher.signal !== signal) continue;
    try {
      const added = enricher.enrich(attributes);
      if (added) Object.assign(attributes, redactMap({ ...added }, masking));
    } catch {}
  }
}
