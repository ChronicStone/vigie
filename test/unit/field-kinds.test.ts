import { describe, expect, test } from "bun:test";
import { valueOf } from "../../server/lib/field-kinds.ts";
import { liveFilter } from "../../server/api/log-match.ts";
import { eventsOf } from "../../server/ingest/json.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { decodeProtobuf } from "../../server/ingest/proto.ts";
import { encodeProtobuf } from "../support/otlp.ts";

type Sent = Record<string, object>;
const asked = (attributes: Sent, more: object = {}) => ({ resourceLogs: [{ resource: { attributes: [] }, scopeLogs: [{ logRecords: [{ timeUnixNano: "1793750000000000000", severityNumber: 9, severityText: "INFO", body: { stringValue: "a line" }, attributes: Object.entries(attributes).map(([key, value]) => ({ key, value })), ...more }] }] }] });
const stored = (attributes: Sent, more?: object) => {
  const [row] = normalizeLogs(asked(attributes, more));
  return { fields: row.LogAttributes as Record<string, string>, kinds: row.Kinds as Record<string, string> };
};
const reads = ({ fields, kinds }: ReturnType<typeof stored>, name: string) => { const { is, text } = valueOf(fields[name], kinds[name]); return [is, text]; };

describe("what was sent is what is read", () => {
  test("a number, a flag and a text that looks like one stay three things", () => {
    const event = stored({ total: { doubleValue: 12.5 }, tries: { intValue: "3" }, paid: { boolValue: false }, zip: { stringValue: "75011" }, said: { stringValue: "true" }, code: { stringValue: "01234" }, tiny: { doubleValue: 1e-9 }, large: { doubleValue: 1e21 } });
    expect(["total", "tries", "paid", "zip", "said", "code", "tiny", "large"].map((name) => reads(event, name))).toEqual([["number", "12.5"], ["number", "3"], ["flag", "false"], ["text", "75011"], ["text", "true"], ["text", "01234"], ["number", "1e-9"], ["number", "1e+21"]]);
    // Only what would be misread has an entry.
    expect(event.kinds).toEqual({ zip: "text", said: "text" });
  });

  test("a null is there, and is not an empty text", () => {
    const event = stored({ coupon: {}, note: { stringValue: "" } });
    expect(event).toEqual({ fields: { note: "" }, kinds: { coupon: "null" } });
    expect([reads(event, "coupon"), reads(event, "note")]).toEqual([["null", ""], ["text", ""]]);
  });

  test("a whole number past 2^53 keeps its digits", () => {
    expect(reads(stored({ id: { intValue: "9007199254740993" } }), "id")).toEqual(["number", "9007199254740993"]);
  });

  test("what is no number is never counted as one", () => {
    expect(["NaN", "Infinity", "0x1F", "e1416", " 12", "1,200"].map((text) => valueOf(text, undefined).is)).toEqual(Array(6).fill("text"));
  });

  test("a list keeps the type of each thing in it, and an empty object is there", () => {
    const { fields } = stored({ sizes: { arrayValue: { values: [{ intValue: "3" }, { stringValue: "1" }, { boolValue: true }, {}] } }, lines: { arrayValue: { values: [{ kvlistValue: { values: [{ key: "sku", value: { stringValue: "LUN-42" } }, { key: "price", value: { intValue: "129" } }] } }] } }, options: { kvlistValue: { values: [] } } });
    expect(fields).toEqual({ sizes: '[3,"1",true,null]', lines: '[{"sku":"LUN-42","price":129}]', options: "{}" });
    expect(reads({ fields, kinds: {} }, "options")).toEqual(["object", "{}"]);
  });

  test("evlog writes a date with its quotes: they are not part of it", () => {
    expect(stored({ paidAt: { stringValue: '"2026-12-25T10:00:00.000Z"' }, quote: { stringValue: '"hello"' } }).fields).toEqual({ paidAt: "2026-12-25T10:00:00.000Z", quote: '"hello"' });
  });

  test("a text its app cut says how long it was, and fields left out are counted", () => {
    const event = stored({ letter: { stringValue: "Madame, Monsieur… [cut, 48,211 characters]" }, own: { stringValue: "[cut, soon]" } }, { droppedAttributesCount: 12 });
    expect(event.kinds).toEqual({ letter: "cut 48211" });
    expect(valueOf(event.fields.letter, event.kinds.letter)).toMatchObject({ is: "text", whole: 48_211 });
    expect(event.fields["vigie.fieldsDropped"]).toBe("12");
  });

  test("protobuf says the same as JSON", () => {
    const attributes: Sent = { zip: { stringValue: "75011" }, tries: { intValue: "3" }, coupon: {}, tags: { arrayValue: { values: [{ intValue: "3" }] } } };
    const [row] = normalizeLogs(decodeProtobuf("logs", encodeProtobuf("logs", asked(attributes, { droppedAttributesCount: 2 }))));
    expect({ fields: row.LogAttributes, kinds: row.Kinds }).toEqual(stored(attributes, { droppedAttributesCount: 2 }));
  });

  test("a name that holds an address is masked beside the text as well, and a secret says nothing of what it was", () => {
    const { fields, kinds } = stored({ "seen.lea@example.com": { stringValue: "42" }, password: { stringValue: "123456" }, "gone.lea@example.com": {} });
    expect(JSON.stringify({ fields, kinds })).not.toContain("lea@");
    expect(fields.password).toBe("[REDACTED]");
    expect(kinds).not.toHaveProperty("password");
    expect(Object.values(kinds).toSorted()).toEqual(["null", "text"]);
  });

  test("a null sent as plain JSON is one too", () => {
    expect(eventsOf('{"coupon":null}').events).toHaveLength(1);
  });
});

test("a line that arrives is filtered as the store would", () => {
  const [row] = normalizeLogs(asked({ zip: { stringValue: "75011" }, total: { doubleValue: 12.5 }, "cart.lines": { arrayValue: { values: [{ kvlistValue: { values: [{ key: "sku", value: { stringValue: "LUN-42" } }, { key: "price", value: { intValue: "129" } }] } }] } }, tags: { arrayValue: { values: [{ stringValue: "vip" }] } }, coupon: {} }));
  const seen = (q: string) => liveFilter({ q, level: "", services: "", pattern: "" })(row, row.LogAttributes);
  expect(["total>12", "zip>1", "zip:75011", "cart.lines.sku:LUN-42", "cart.lines.sku:LUN-43", "cart.lines.price>100", "cart.lines.sku!=LUN-42", "tags:vip", "tags:new", "cart.lines.sku:*", "coupon:*", "none.at.all:*"].map((q) => [q, seen(q)])).toEqual([
    ["total>12", true], ["zip>1", false], ["zip:75011", true], ["cart.lines.sku:LUN-42", true], ["cart.lines.sku:LUN-43", false], ["cart.lines.price>100", true], ["cart.lines.sku!=LUN-42", false], ["tags:vip", true], ["tags:new", false], ["cart.lines.sku:*", true], ["coupon:*", false], ["none.at.all:*", false],
  ]);
});
