/** Runs an app of a test, and gives each event that left it as `kind: what it says`, without what changes each time it runs. */
import { expect, test } from "bun:test";
import { standIn } from "./traces.ts";

type Said = Record<string, string>;
const kindOf = (value: Record<string, unknown> = {}) => {
  const [[kind, held] = ["none", ""]] = Object.entries(value);
  return kind === "stringValue" ? String(held) : kind === "arrayValue" ? JSON.stringify((held as { values: Record<string, unknown>[] }).values.map((one) => Object.values(one)[0])) : `${kind.replace("Value", "")} ${String(held)}`;
};
const steady = (name: string, text: string) => {
  if (/^(?:durationMs|duration|emails\.durationMs)$/.test(name)) return text.replace(/[\d.]+/, "#");
  // Its files are of this computer. What a person is told of it is in its first line.
  if (name.endsWith("stack")) return text.split("\n")[0]!;
  return text.replace(/[\da-f]{8}-[\da-f-]{27}/g, "<id>").replace(/2\d{3}-\d\d-\d\dT[\d:.]+Z/g, "<now>");
};
export async function play(app: string, env: Record<string, string> = {}) {
  const vigie = standIn();
  try {
    const ran = Bun.spawn(["node", app], { env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url, VIGIE_SERVICE: "shop-api", VIGIE_ENVIRONMENT: "production", VIGIE_RELEASE: "7f3a1c9", VIGIE_IGNORE: "", ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text()]);
    if (await ran.exited) throw new Error(err);
    const events = vigie.lines.map(({ traceId, severityText = "", attributes = [] }): Said => ({
      is: `${severityText}${traceId ? " in a trace" : ""}`,
      ...Object.fromEntries(attributes.map(({ key, value }) => [key, steady(key, kindOf(value))])),
    }));
    return { events, apps: vigie.apps, spans: vigie.spans, out, err };
  } finally {
    await vigie.stop();
  }
}

const NO_EVLOG = `--import=${new URL("no-evlog.mjs", import.meta.url).href}`;
const sorted = (events: Said[]) => events.map((event) => JSON.stringify(Object.fromEntries(Object.entries(event).sort()))).sort();

/** What holds for each framework: `app` says it all, and `before` is what version 2.3 sent of that. */
export function saysAsBefore(app: string, before: Said[]) {
  test("an app without evlog sends each event as 2.3 did, field by field", async () => {
    const { events, apps } = await play(app, { NODE_OPTIONS: NO_EVLOG });
    expect(sorted(events)).toEqual(sorted(before));
    expect(apps[0]).toMatchObject({ "service.name": "shop-api", "deployment.environment": "production", "service.version": "7f3a1c9" });
  }, 60_000);

  test("in development, one request is one event: what we print of it is not heard as a line of the app", async () => {
    const { events, out } = await play(app, { VIGIE_ENVIRONMENT: "development", NODE_ENV: "development", ONE: "/orders/7,/caught" });
    expect(events.map(({ path }) => path)).toEqual(["/orders/7", "/caught"]);
    const shown = Bun.stripANSI(out);
    expect(shown).toMatch(/WARN \[shop-api\] GET \/orders\/7 200 in \d+ms/);
    expect(shown).toMatch(/warn Stock is low for a\*\*\*@\*\*\*\.example/);
    expect(shown).toMatch(/ERROR \[shop-api\] GET \/caught 200 in \d+ms\n  ├─ error: The label did not print\n  │    code: OUT_OF_STOCK\n  │    at .*wire/);
    expect(shown).toContain("caused by: TypeError: fetch failed");
  }, 60_000);
}
