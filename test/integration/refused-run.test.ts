/** A run whose work was refused, and whose job failed all the same: what Vigie shows of it. */
import { beforeAll, expect, test } from "bun:test";
import { hostOf, logOf } from "../../sdk/host.ts";
import { connect, type Wire } from "../../sdk/runtime.ts";
import { forVigie } from "../../server/access/reading.ts";
import { type Actor } from "../../server/api/http.ts";
import { queueBoard } from "../../server/api/queues.ts";
import { runFile } from "../../server/api/run-file.ts";
import { runList } from "../../server/api/runs.ts";
import { inQueue, standing } from "../../server/api/standing.ts";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const env = config.mainEnvironment;

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);

test.skipIf(!CH)("its job failed, it says why it was refused, and nobody is called for it", async () => {
  const lines: object[] = [];
  const stop = connect({ version: "test", side: "server", emit() {}, begin: () => ({ within: (work) => work(), step: (_, work) => work(), end() {} }), measure() {}, record: (event: Wire, time) => void lines.push({ service: "worker", environment: "production", timestamp: new Date(time).toISOString(), ...event }) }, true);
  const host = hostOf({ name: "press-queue", version: 1 });
  const ends = (id: string, denied: boolean, end: (run: ReturnType<typeof host.run>) => void) => {
    const run = host.run({ name: "results.store", id, attempt: 1 });
    run.within(() => {});
    if (denied) logOf(run)!.set({ outcome: "denied", reason: "ACCOUNT_MISMATCH" });
    end(run);
  };
  ends("refused", true, (run) => run.failed(new Error("It is of another account"), { last: true }));
  ends("returned", true, (run) => run.done());
  ends("broken", false, (run) => run.failed(new Error("The disk is full"), { last: true }));
  stop();
  expect((await handleSent(new Request("http://127.0.0.1/v1/events", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(lines) }), "127.0.0.1")).status).toBe(200);
  await flushAll();
  const [stands, page] = await forVigie(() => Promise.all([standing({ env, to: Date.now() + 1_000 }, ["refused", "returned", "broken"]), runFile({ id: "refused", env, to: Date.now() + 1_000 }, actor)]));
  expect(["refused", "returned", "broken"].map((id) => stands.get(id)?.state)).toEqual(["refused", "refused", "failed"]);
  // Its queue has no such word: what can be asked of it is what is asked of a job that failed, or of one that is done.
  expect(["refused", "returned", "broken"].map((id) => inQueue(stands.get(id)!))).toEqual(["failed", "done", "failed"]);
  expect(page).toMatchObject({ state: "REFUSED", stands: "failed", same: 0, tries: [{ failed: false, refused: true, issue: "", code: "ACCOUNT_MISMATCH", message: "It is of another account" }] });
  expect(page.logs.map(({ says }) => says)).toContain("Refused: It is of another account");
  // Counted apart: neither with what failed nor with what is finished.
  const day = { env, from: Date.now() - 3_600_000, to: Date.now() + 1_000, services: "" };
  const [refused, failed, done, board] = await forVigie(() => Promise.all([...(["refused", "failed", "done"] as const).map((state) => runList({ ...day, state })), queueBoard(day)]));
  expect([refused, failed, done].map((list) => (list as Awaited<ReturnType<typeof runList>>).rows.map(({ id }) => id).toSorted())).toEqual([["refused", "returned"], ["broken"], []]);
  expect((refused as Awaited<ReturnType<typeof runList>>).rows[0]!.cause).toBe("results.store ACCOUNT_MISMATCH");
  expect((board as Awaited<ReturnType<typeof queueBoard>>).queues.find(({ id }) => id === "results.store")).toMatchObject({ refused: 2, gaveUp: 1, finished: 0 });
  // What an objective counts, and what opens an issue.
  expect(await query("SELECT TaskId AS id, Outcome AS outcome FROM logs WHERE Kind = 'task' ORDER BY id")).toEqual([{ id: "broken", outcome: "failed" }, { id: "refused", outcome: "denied" }, { id: "returned", outcome: "denied" }]);
  expect(db.query("SELECT message FROM issues").all()).toEqual([{ message: "The disk is full" }]);
}, 60_000);
