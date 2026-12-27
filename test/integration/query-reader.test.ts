import { expect, setDefaultTimeout, test } from "bun:test";

// It makes a whole database, on a machine that may be busy.
setDefaultTimeout(60_000);
const CH = process.env.CLICKHOUSE_URL;
const database = `vigie_query_reader_${process.pid}`;

/** The server's own way to its store, in a process of its own because the address is read once, at start. */
const script = `
  const { exec, insert } = await import("./server/lib/clickhouse.ts");
  const { migrate } = await import("./server/schema.ts");
  const { answer } = await import("./server/query/index.ts");
  const now = Date.now();
  const bounds = { vocabulary: { signals: {}, flows: {} }, environment: "PRD", time: { from: now - 3_600_000, to: now, now }, reads: "everything", sees: { people: "shown", sql: true } };
  const ask = async (query) => { const { cost, ...answered } = await answer(query, bounds); return answered; };
  const typed = (text) => ({ $sql: { texts: [text], holes: [] } });
  if (process.env.AWAY) { console.log(JSON.stringify(await ask({ from: "logs", measure: "count" }))); process.exit(0); }
  await migrate();
  try {
    await insert("logs", JSON.stringify({ Timestamp: new Date(now - 60_000).toISOString(), ServiceName: "api", Environment: "PRD", LogAttributes: { method: "GET", "route.pattern": "a\\\\b\\n\\t'c'", status: "200" } }));
    console.log(JSON.stringify({
      odd: await ask({ from: "requests", where: [{ route: "a\\\\b\\n\\t'c'" }], measure: "count" }),
      half: await ask(typed("SELECT repeat('x', 5000) FROM numbers(900) UNION ALL SELECT toString(throwIf(sleep(1) = 0, 'broken'))")),
      wrong: await ask(typed("SELECT nothing")),
      limited: await answer(typed("SELECT count() AS n FROM logs"), { ...bounds, reads: { project: { id: "1", dataKey: "other" }, environments: null } }),
    }));
  } finally {
    await exec("DROP DATABASE " + process.env.CLICKHOUSE_DATABASE + " SYNC");
  }
`;
const run = async (env: Record<string, string>) => {
  const child = Bun.spawn(["bun", "-e", script], { cwd: `${import.meta.dir}/../..`, env: { ...process.env, CLICKHOUSE_DATABASE: database, ...env }, stdout: "pipe", stderr: "pipe" });
  const [out, errors] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(errors);
  return JSON.parse(out);
};

test.skipIf(!CH)("ClickHouse says 200 and then fails: half an answer is not an answer", async () => {
  const { odd, half, wrong, limited } = await run({});
  expect(odd).toEqual({ state: "measured", data: { shape: "one", value: 1, of: 1 } });
  expect(half).toMatchObject({ state: "failed", problem: { says: expect.stringContaining("broken") } });
  expect(wrong).toMatchObject({ state: "failed" });
  expect(limited).toMatchObject({ state: "measured", data: { rows: [{ n: 0 }] } });
});

test("a store that is away is a failure, not a zero", async () => {
  expect(await run({ AWAY: "1", CLICKHOUSE_URL: "http://127.0.0.1:9" })).toEqual({ state: "failed", problem: { at: "the question", says: "Vigie's database does not answer." } });
});
