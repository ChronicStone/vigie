import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { liveFilter } from "../../server/api/log-match.ts";
import { filterSql, logRows, parseSearch } from "../../server/api/logs.ts";
import { logVolume } from "../../server/api/log-page.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { exec, insert, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** What an app sent, asked for again in every way: by the page, by an alert, and on lines as they arrive. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Date.now();
const window = { env: "DEV", from: NOW - 3_600_000, to: NOW + 1_000 };

type Any = { stringValue: string } | { intValue: string } | { doubleValue: number } | { boolValue: boolean } | { arrayValue: { values: Any[] } } | { kvlistValue: { values: { key: string; value: Any }[] } } | Record<never, never>;
const any = (value: unknown): Any => {
  if (value === null) return {};
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (typeof value === "number") return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(any) } };
  return { kvlistValue: { values: Object.entries(value as object).map(([key, held]) => ({ key, value: any(held) })) } };
};
const EVENTS: Record<string, unknown>[] = [
  { name: "a", total: 129.5, zip: "75011", paid: true, coupon: null, tags: ["vip", "new"], cart: { lines: [{ sku: "LUN-42", price: 129 }, { sku: "BOU-1", price: 12 }] }, prénom: "Zoé" },
  { name: "b", total: "129.5", zip: "01234", paid: "true", coupon: "NOEL", tags: "vip", cart: { lines: [{ sku: "LUN-7", price: 8, gift: true }] } },
  { name: "c", total: 0, tags: [3, 42], cart: { lines: [], sku: "LUN-42" }, score: "NaN" },
  // evlog sends a list of objects as one text.
  { name: "d", total: -3, cart: { lines: '[{"sku":"LUN-42","price":1}]' }, note: "[not a list" },
];
const row = (event: Record<string, unknown>, i: number) => normalizeLogs({ resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "shop" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: `${NOW - 60_000 - i}000000`, severityNumber: 9, body: { stringValue: "sold" }, attributes: Object.entries(event).map(([key, value]) => ({ key, value: any(value) })) }] }] }] })[0];
const rows = EVENTS.map(row);

const ASKED: Record<string, string> = {
  "total>100": "a", "total>=0": "a c", "total<0": "d", "total:0": "c", "total:129.5": "a b", "total!=0": "a b d",
  "zip>1": "", "zip:75011": "a", "zip^75": "a", "paid:true": "a b",
  "cart.lines.sku:LUN-42": "a d", "cart.lines.sku~lun": "a b d", "cart.lines.sku!=LUN-42": "b c", "cart.lines.sku^BOU": "a", "cart.lines.price>100": "a", "cart.lines.price<10": "b d", "cart.lines.gift:true": "b", "cart.lines.gift:*": "b", "cart.sku:LUN-42": "c",
  "tags:vip": "a b", "tags:42": "c", "tags:new": "a", "tags!=vip": "c d", "tags>40": "c",
  "coupon:*": "b", "note:*": "d", "prénom:Zoé": "a", "score<5": "", "nothing.like.this:1": "",
};
beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("logs", rows.map((one) => JSON.stringify(one)).join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

const names = (found: { attributes: Record<string, string> }[]) => found.map(({ attributes }) => attributes.name).toSorted().join(" ");

describe.skipIf(!CH)("what was sent can be asked for as it was sent", () => {
  test.each(Object.entries(ASKED))("%s finds %p", async (q, expected) => {
    const page = await logRows({ ...window, q });
    const ids = page.rows.map(({ id }) => id);
    expect(rows.filter(({ EventId }) => ids.includes(EventId)).map(({ LogAttributes }) => LogAttributes.name).toSorted().join(" ")).toBe(expected);
    expect((await logVolume({ ...window, q })).lines).toBe(ids.length);

    // An alert, which does not look first at which fields are lists.
    const params: Record<string, unknown> = {};
    const alerted = await query<{ attributes: Record<string, string> }>(`SELECT LogAttributes AS attributes FROM logs WHERE ${filterSql(parseSearch(q).filters, params).join(" AND ")}`, { params: params as never });
    expect(names(alerted)).toBe(expected);

    const live = liveFilter({ q, level: "", services: "", pattern: "" });
    expect(names(rows.filter((one) => live(one, one.LogAttributes)).map(({ LogAttributes }) => ({ attributes: LogAttributes })))).toBe(expected);
  });

  test("chosen by a field, the newest come first and each page goes on where the last one stopped", async () => {
    // Nine in the last minutes and thirty-one over the hour before: the first page is found there, the others are not.
    const sent = Array.from({ length: 40 }, (_, i) => ({ ...rows[0]!, EventId: `turn${i}`, Timestamp: new Date(NOW - (i < 9 ? i * 10_000 : i * 80_000)).toISOString(), LogAttributes: { name: "turn", turn: String(i) } }));
    await insert("logs", sent.map((one) => JSON.stringify(one)).join("\n"));
    const seen: string[] = [];
    let before: number | undefined;
    for (let page = 0; page < 6; page++) {
      const { rows: found, next } = await logRows({ ...window, q: "name:turn turn>=0", limit: 8, ...(before && { before }) });
      seen.push(...found.map(({ id }) => id));
      if (next === null) break;
      before = next;
    }
    expect(seen).toEqual(sent.map(({ EventId }) => EventId));
  });

  test("a value nobody else has is found without reading the others", async () => {
    const [plan] = await query<{ explain: string }>("SELECT arrayStringConcat(groupArray(explain), '\n') AS explain FROM (EXPLAIN indexes = 1 SELECT count() FROM logs WHERE LogAttributes['zip'] = '75011')");
    expect(plan!.explain).toContain("idx_values");
  });
});
