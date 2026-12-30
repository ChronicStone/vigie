import { standIn } from "./traces.ts";

type Row = Record<string, string>;
export type Said = {
  /** The events of the requests and of the jobs, by their address or their job and its try, as they were sent. */
  requests: Record<string, Row>; jobs: Record<string, Row>;
  /** Each line of the logger. */
  lines: { level: string; message: string; trace_id?: string; [field: string]: unknown }[];
  /** What a test hears of the same, without an address. */
  heard?: { requests: { event: Record<string, any> }[]; runs: { event: Record<string, any> }[]; lines: { level: string; message?: string }[] };
};

/** Runs a shop of `ways` and gives what Vigie has of it. */
export async function shopWith(main: string, runtime: "node" | "bun", way: "evlog" | "pino" | "none", more: Record<string, string> = {}): Promise<Said> {
  const vigie = more.TEST ? undefined : standIn();
  try {
    const ran = Bun.spawn([runtime, main], { cwd: main.replace(/[^/]*$/, ""), env: { PATH: process.env.PATH, WAY: way, NODE_ENV: "production", ...(vigie && { VIGIE_URL: vigie.url, VIGIE_KEY: "k" }), VIGIE_SERVICE: "shop-api", VIGIE_ENVIRONMENT: "production", HOST: "127.0.0.1", PORT: "0", ...more }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    const [out, err] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text()]);
    if (await ran.exited) throw new Error(err);
    const rows = (vigie?.lines ?? []).map(({ attributes, severityText }) => ({ level: severityText, ...Object.fromEntries((attributes as { key: string; value?: object }[]).map(({ key, value }) => [key, String(Object.values(value ?? {})[0])])) }) as Row);
    const heard = /HEARD (.*)/.exec(out);
    return {
      requests: Object.fromEntries(rows.filter(({ method }) => method).map((row) => [row.path, row])),
      jobs: Object.fromEntries(rows.filter((row) => row["task.kind"]).map((row) => [`${row["task.kind"]} ${row["task.attempt"]}`, row])),
      lines: (vigie?.events ?? []) as Said["lines"],
      ...(heard && { heard: JSON.parse(heard[1]!) as Said["heard"] }),
    };
  } finally {
    await vigie?.stop();
  }
}
