import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { decodeProtobuf } from "../../../server/ingest/proto.ts";

type Span = { name: string; kind: string; above: string; attributes: Record<string, string> };
type Seen = { theirs: Span[]; vigie: Span[]; said: string };
const root = join(import.meta.dir, "../../..");
/** What changes from one run to the next, or with how the app is started. Sentry reads the name of the system in a file while the app starts: its first requests may leave without it. */
const VARIES = /port|address|url\.full|user_agent|http\.url|http\.host|sentry\.|^app\.|^device\.|^os\.|profiler|thread|process|\.ip|request\.header/;

/** The tree of what was sent, without its ids and its times. */
function spansOf(body: Uint8Array, path: string): (Span & { id: string; parent: string })[] {
  const value = (of: any) => String(of?.stringValue ?? of?.intValue ?? of?.boolValue ?? of?.doubleValue ?? JSON.stringify(of));
  if (path.includes("/v1/traces")) return (body[0] === 0x7b ? JSON.parse(new TextDecoder().decode(body)) : decodeProtobuf("traces", body)).resourceSpans.flatMap(({ scopeSpans }: any) => scopeSpans.flatMap(({ spans }: any) => spans.map((span: any) => ({ id: String(span.spanId), parent: String(span.parentSpanId ?? ""), name: span.name, kind: String(span.kind), above: "", attributes: Object.fromEntries((span.attributes ?? []).map(({ key, value: of }: any) => [key, value(of)])) }))));
  // An envelope of Sentry: a line for each header, and its item.
  return new TextDecoder().decode(body).split("\n").flatMap((line) => {
    const item = line.startsWith("{") ? (JSON.parse(line) as any) : {};
    if (item.version === 2) return item.items.map(({ span_id: id, parent_span_id: parent = "", name, attributes }: any) => ({ id, parent, name, kind: "", above: "", attributes: Object.fromEntries(Object.entries<any>(attributes).map(([key, { value }]) => [key, value])) }));
    if (item.type !== "transaction") return [];
    const { span_id: id, parent_span_id: parent = "", op, data = {} } = item.contexts.trace;
    return [{ id, parent, name: item.transaction, kind: op, above: "", attributes: data }, ...item.spans.map((span: any) => ({ id: span.span_id, parent: span.parent_span_id, name: span.description, kind: span.op ?? "", above: "", attributes: span.data ?? {} }))];
  });
}
const tree = (spans: (Span & { id: string; parent: string })[]): Span[] => {
  const names = new Map(spans.map(({ id, name }) => [id, name]));
  return spans
    .map(({ id: _, parent, name, kind, attributes }) => ({ name, kind, above: names.get(parent) ?? "", attributes: Object.fromEntries(Object.entries(attributes).filter(([key]) => !VARIES.test(key)).map(([key, value]) => [key, String(value)]).toSorted()) }))
    .toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
};

/** Starts a server on Node.js with these arguments, asks it for three orders, and gives what their collector and Vigie got. */
export async function run(app: string, args: readonly string[], env: Record<string, string> = {}, refuses = false): Promise<Seen> {
  const got = { theirs: [] as ReturnType<typeof spansOf>, vigie: [] as ReturnType<typeof spansOf> };
  const collector = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (refuses && pathname.startsWith("/vigie")) return Response.json({ error: "No" }, { status: 401 });
      const raw = new Uint8Array(await request.arrayBuffer());
      const body = request.headers.get("content-encoding") === "gzip" ? new Uint8Array(gunzipSync(raw)) : raw;
      if (/traces$|envelope\/$/.test(pathname)) got[pathname.startsWith("/vigie") ? "vigie" : "theirs"].push(...spansOf(body, pathname));
      return Response.json({});
    },
  });
  const base = `http://127.0.0.1:${collector.port}`;
  const child = Bun.spawn(["node", ...args, join(import.meta.dir, app)], { cwd: root, env: { PATH: process.env.PATH, HOME: process.env.HOME, COLLECTOR: base, VIGIE_URL: `${base}/vigie`, ...env }, stdout: "pipe", stderr: "pipe" });
  let said = "";
  const reading = [child.stdout, child.stderr].map(async (stream) => {
    for await (const chunk of stream) said += new TextDecoder().decode(chunk);
  });
  try {
    for (let i = 0; i < 800 && !/port \d+/.test(said) && child.exitCode === null; i++) await Bun.sleep(50);
    const port = /port (\d+)/.exec(said)?.[1];
    if (!port) throw new Error(`It did not start:\n${said}`);
    for (const id of ["a", "b", "c"]) await (await fetch(`http://127.0.0.1:${port}/orders/${id}`)).text();
    // Until nothing more comes.
    for (let before = -1, still = 0; still < 6; still = before === got.theirs.length + got.vigie.length ? still + 1 : 0, before = got.theirs.length + got.vigie.length) await Bun.sleep(300);
  } finally {
    child.kill("SIGKILL");
    await child.exited;
    await Promise.all(reading);
    await collector.stop(true);
  }
  return { theirs: tree(got.theirs), vigie: tree(got.vigie), said };
}
