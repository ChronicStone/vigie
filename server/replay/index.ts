import { createInterface } from "node:readline";
import { type AskJson, type ConditionJson, type Duration, type Problem, type QueryJson } from "../../sdk/json/index.ts";
import { exec, insert } from "../lib/clickhouse.ts";
import { HERE } from "../ingest/origin.ts";
import { answer, watch, type Bounds } from "../query/index.ts";
import { Refused, refuse } from "../query/refused.ts";
import { milliseconds } from "../query/time.ts";
import { rowOf, type Written } from "./event.ts";

/**
 * What `replay()` of the SDK talks to: one line of JSON for each thing asked, one for each answer. Every replay is an
 * environment of its own in one database, so tests that run at once never see each other.
 */

type Asked = { id: number; place: string; now: number } & (
  | { does: "write"; events: (Omit<Written, "at"> & { time: Duration })[] }
  | ({ does: "read"; query: QueryJson } & Bounds["vocabulary"])
  | ({ does: "watch"; query: AskJson; when: ConditionJson } & Bounds["vocabulary"])
  | { does: "forget" }
);

/** When the first event of each replay happened. */
const began = new Map<string, number>();
const TABLES = ["logs", "spans", "metrics_gauge"] as const;

const boundsOf = ({ place, now }: Asked, vocabulary: Bounds["vocabulary"]): Bounds => ({ vocabulary, environment: place, time: { from: (began.get(place) ?? now) - 1, to: now + 1, now }, reads: "everything", sees: { people: "shown", sql: true } });

async function done(asked: Asked): Promise<unknown> {
  switch (asked.does) {
    case "write":
      return write(asked);
    case "read": {
      const answered = await answer(asked.query, boundsOf(asked, asked));
      if (answered.state === "failed") throw new Refused(answered.problem);
      return answered.state === "measured" ? answered.data : null;
    }
    case "watch": {
      const { query, when } = asked;
      if ("unusual" in when) return refuse("watch", "Unusual is against the past weeks, which a test does not have.", "Try the question itself with read().");
      const { time: _, ...bounds } = boundsOf(asked, asked);
      const judged = await watch({ watch: query, when }, bounds, asked.now + 1);
      if (judged.state === "failed") throw new Refused(judged.problem);
      return judged.state === "judged" ? judged.verdicts : [];
    }
    case "forget":
      began.delete(asked.place);
      await Promise.all(TABLES.map((table) => exec(`DELETE FROM ${table} WHERE Environment = '${asked.place}'`, { settings: { lightweight_deletes_sync: 0 } })));
      return undefined;
  }
}

async function write(asked: Asked & { does: "write" }) {
  const { place, now } = asked;
  const events = asked.events.map(({ time, ...event }) => ({ ...event, at: now - milliseconds(time) }));
  began.set(place, Math.min(now, ...events.map(({ at }) => at)));
  const rows = events.map((event) => rowOf(event, { ...HERE, environment: place }));
  await Promise.all(TABLES.map(async (table) => {
    const lines = rows.flatMap((each) => (each.table === table ? [JSON.stringify(each.row)] : []));
    if (lines.length) await insert(table, lines.join("\n"));
  }));
  // A signal takes what it is told to take. An event it does not take would make every test on it say nothing, silently.
  const kinds = Map.groupBy(events, ({ query }) => JSON.stringify(query));
  await Promise.all([...kinds.values()].map(async (those) => {
    const { query, signals, flows } = those[0]!;
    const { from, where } = query;
    const answered = await answer({ from, where, measure: "count" }, boundsOf(asked, { signals, flows }));
    if (answered.state === "failed") throw new Refused(answered.problem);
    const found = answered.state === "measured" && answered.data.shape === "one" ? answered.data.value : 0;
    if (found >= those.length) return;
    const wants = [...(where ?? []), ...(signals[from]?.where ?? [])];
    refuse(from, `${those.length === 1 ? "The event this test writes is" : `${those.length - found} of the ${those.length} events this test writes are`} not what this question is about. It wants ${JSON.stringify(wants)}.`, "Give the event a value that fits.");
  }));
}

/** One answer for each line, until there are no more. */
export async function serveReplay() {
  const working = new Set<Promise<void>>();
  for await (const line of createInterface({ input: process.stdin })) {
    const asked = JSON.parse(line) as Asked;
    const say = (said: { value?: unknown; problem?: Problem }) => void process.stdout.write(`${JSON.stringify({ id: asked.id, ...said })}\n`);
    const work: Promise<void> = done(asked)
      .then((value) => say({ value }), (error: Error) => say({ problem: error instanceof Refused ? error.problem : { at: "", says: error.message } }))
      .finally(() => working.delete(work));
    working.add(work);
  }
  await Promise.all(working);
}
