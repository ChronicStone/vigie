import { expect, test } from "bun:test";
import { decodeProtobuf } from "../../server/ingest/proto.ts";
import { encodeProtobuf, referenceDecode } from "../support/otlp.ts";

const attribute = (key: string, value: object) => ({ key, value });
const everyValue = [
  attribute("text", { stringValue: "café, 注文, 🧭" }),
  attribute("empty", { stringValue: "" }),
  attribute("yes", { boolValue: true }),
  attribute("no", { boolValue: false }),
  attribute("zero", { intValue: "0" }),
  attribute("small", { intValue: "-1" }),
  attribute("past 2^53", { intValue: "9007199254740993" }),
  attribute("largest", { intValue: "9223372036854775807" }),
  attribute("smallest", { intValue: "-9223372036854775808" }),
  attribute("number", { doubleValue: -0.125 }),
  attribute("bytes", { bytesValue: new Uint8Array([0, 1, 254, 255]) }),
  attribute("list", { arrayValue: { values: [{ stringValue: "a" }, { intValue: "2" }, { arrayValue: { values: [] } }] } }),
  attribute("map", { kvlistValue: { values: [attribute("inner", { kvlistValue: { values: [attribute("deep", { boolValue: true })] } })] } }),
  attribute("nothing", {}),
];
const resource = { attributes: everyValue };
const id = (length: number) => new Uint8Array(length).map((_, i) => i * 17);

const traces = {
  resourceSpans: [
    {
      resource,
      scopeSpans: [
        {
          scope: { name: "http", version: "1.0" },
          spans: [
            { traceId: id(16), spanId: id(8), parentSpanId: id(8), name: "GET /", kind: 2, startTimeUnixNano: "1798151512654123456", endTimeUnixNano: "18446744073709551615", attributes: everyValue, events: [{ timeUnixNano: "1", name: "exception", attributes: everyValue }], status: { code: 2, message: "boom" } },
            { name: "no fields" },
          ],
        },
        {},
      ],
    },
    {},
  ],
};
const logs = { resourceLogs: [{ resource, scopeLogs: [{ logRecords: [{ timeUnixNano: "1798151512654123456", observedTimeUnixNano: "5", severityNumber: 17, severityText: "ERROR", body: { stringValue: "x".repeat(20_000) }, attributes: everyValue, traceId: id(16), spanId: id(8) }] }] }] };
const metrics = {
  resourceMetrics: [
    {
      scopeMetrics: [
        {
          metrics: [
            { name: "g", unit: "1", description: "d", gauge: { dataPoints: [{ asInt: "-42", timeUnixNano: "7" }, { asDouble: 0.5, attributes: everyValue }] } },
            { name: "s", sum: { isMonotonic: true, aggregationTemporality: 2, dataPoints: [{ asDouble: 1e300 }] } },
            { name: "h", histogram: { aggregationTemporality: 1, dataPoints: [{ count: "3", sum: 4.5, bucketCounts: ["1", "0", "2"], explicitBounds: [0.1, 5], min: 0, max: 4 }] } },
          ],
        },
      ],
    },
  ],
};

/** The other steps that a step names are the one thing sent that Vigie does not read. */
const withoutLinks = (read: unknown) => JSON.parse(JSON.stringify(read, (key, value) => (key === "links" ? undefined : value))) as unknown;

test("protobuf: every field and every kind of value reads as protobufjs reads it", () => {
  for (const [signal, payload] of [["traces", traces], ["logs", logs], ["metrics", metrics]] as const) {
    const bytes = encodeProtobuf(signal, payload);
    expect(decodeProtobuf(signal, bytes)).toEqual(withoutLinks(referenceDecode(signal, bytes)));
  }
  const span = decodeProtobuf("traces", encodeProtobuf("traces", traces)).resourceSpans[0].scopeSpans[0].spans[0];
  expect(span.traceId).toBe("00112233445566778899aabbccddeeff");
  expect(span.startTimeUnixNano).toBe("1798151512654123456");
  expect(span.endTimeUnixNano).toBe("18446744073709551615");
});

test("protobuf: repeated numbers read the same packed or one by one", () => {
  const point = (body: number[]) => new Uint8Array([10, body.length + 8, 18, body.length + 6, 18, body.length + 4, 74, body.length + 2, 10, body.length, ...body]);
  const eight = (n: number) => [n, 0, 0, 0, 0, 0, 0, 0];
  const read = (body: number[]) => decodeProtobuf("metrics", point(body)).resourceMetrics[0].scopeMetrics[0].metrics[0].histogram.dataPoints[0].bucketCounts;
  expect(read([50, 16, ...eight(3), ...eight(4)])).toEqual(["3", "4"]);
  expect(read([49, ...eight(3), 49, ...eight(4)])).toEqual(["3", "4"]);
});

test("protobuf: fields Vigie does not know are passed over", () => {
  const bytes = encodeProtobuf("logs", logs);
  // Field 99, one of each wire type: a number, eight bytes, a string, four bytes.
  const unknown = [0x98, 6, 200, 1, 0x99, 6, 1, 2, 3, 4, 5, 6, 7, 8, 0x9a, 6, 2, 65, 66, 0x9d, 6, 1, 2, 3, 4];
  expect(decodeProtobuf("logs", new Uint8Array([...unknown, ...bytes, ...unknown]))).toEqual(decodeProtobuf("logs", bytes));
});

test("protobuf: a cut or corrupt message is refused, and never loops or reads outside itself", () => {
  const bytes = encodeProtobuf("logs", { resourceLogs: [{ scopeLogs: [{ logRecords: [{ body: { stringValue: "hello" }, timeUnixNano: "1798151512654123456" }] }] }] });
  for (let length = 1; length < bytes.length; length++) expect(() => decodeProtobuf("logs", bytes.slice(0, length)), `cut at ${length}`).toThrow();
  // A view into a larger buffer must stop at its own end, not at the buffer's.
  const wide = new Uint8Array([...bytes, ...bytes]);
  expect(() => decodeProtobuf("logs", wide.subarray(0, bytes.length - 1))).toThrow();
  expect(() => decodeProtobuf("logs", new Uint8Array(12).fill(255))).toThrow("too long");
  let seed = 7;
  for (let round = 0; round < 2000; round++) {
    const broken = Uint8Array.from(bytes);
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    broken[seed % broken.length] = (seed >>> 8) & 255;
    try {
      decodeProtobuf("logs", broken);
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
    }
  }
});

test("protobuf: values nested to overflow the stack are refused", () => {
  // protobufjs refuses to write this, so it is wrapped by hand: a field number, a length, the bytes.
  const wrap = (field: number, body: number[]): number[] => [(field << 3) | 2, ...(body.length < 128 ? [body.length] : [(body.length & 127) | 128, body.length >> 7]), ...body];
  let value = wrap(1, [65]);
  for (let i = 0; i < 120; i++) value = wrap(5, wrap(1, value));
  const bytes = new Uint8Array(wrap(1, wrap(2, wrap(2, wrap(5, value)))));
  expect(() => decodeProtobuf("logs", bytes)).toThrow("nested too deep");
});
