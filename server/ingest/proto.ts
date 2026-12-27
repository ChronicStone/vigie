/**
 * OTLP protobuf, read straight into the shape OTLP/JSON has: ids as hex, 64-bit numbers as text, and only the fields Vigie
 * uses. Protobuf libraries write their decoders at run time, which the compiled binary has to interpret, so this reads the
 * wire itself. Field numbers come from opentelemetry-proto. test/unit/proto.test.ts holds it to protobufjs.
 */
export type Signal = "traces" | "logs" | "metrics";

type Kind = "string" | "bool" | "int32" | "int64" | "double" | "fixed64" | "sfixed64" | "hex" | "message";
type Field = { name: string; kind: Kind; many: boolean; message: Message | null };
type Message = { fields: (Field | undefined)[]; lists: string[] };
type Row = Record<string, unknown>;

const one = (name: string, kind: Kind): Field => ({ name, kind, many: false, message: null });
const many = (name: string, kind: Kind): Field => ({ name, kind, many: true, message: null });
const child = (name: string, message: Message): Field => ({ name, kind: "message", many: false, message });
const list = (name: string, message: Message): Field => ({ name, kind: "message", many: true, message });

function fill(message: Message, fields: Record<number, Field>) {
  for (const [id, field] of Object.entries(fields)) {
    message.fields[Number(id)] = field;
    if (field.many) message.lists.push(field.name);
  }
  return message;
}
const define = (fields: Record<number, Field>) => fill({ fields: [], lists: [] }, fields);

const AnyValue: Message = { fields: [], lists: [] };
const KeyValue = define({ 1: one("key", "string"), 2: child("value", AnyValue) });
const ArrayValue = define({ 1: list("values", AnyValue) });
const KeyValueList = define({ 1: list("values", KeyValue) });
fill(AnyValue, {
  1: one("stringValue", "string"),
  2: one("boolValue", "bool"),
  3: one("intValue", "int64"),
  4: one("doubleValue", "double"),
  5: child("arrayValue", ArrayValue),
  6: child("kvlistValue", KeyValueList),
  7: one("bytesValue", "hex"),
});
const Resource = define({ 1: list("attributes", KeyValue) });
const Scope = define({ 1: one("name", "string"), 2: one("version", "string") });

const Event = define({ 1: one("timeUnixNano", "fixed64"), 2: one("name", "string"), 3: list("attributes", KeyValue) });
const Status = define({ 2: one("message", "string"), 3: one("code", "int32") });
const Span = define({
  1: one("traceId", "hex"),
  2: one("spanId", "hex"),
  4: one("parentSpanId", "hex"),
  5: one("name", "string"),
  6: one("kind", "int32"),
  7: one("startTimeUnixNano", "fixed64"),
  8: one("endTimeUnixNano", "fixed64"),
  9: list("attributes", KeyValue),
  11: list("events", Event),
  15: child("status", Status),
});
const ScopeSpans = define({ 1: child("scope", Scope), 2: list("spans", Span) });
const ResourceSpans = define({ 1: child("resource", Resource), 2: list("scopeSpans", ScopeSpans) });

const LogRecord = define({
  1: one("timeUnixNano", "fixed64"),
  2: one("severityNumber", "int32"),
  3: one("severityText", "string"),
  5: child("body", AnyValue),
  6: list("attributes", KeyValue),
  7: one("droppedAttributesCount", "int32"),
  9: one("traceId", "hex"),
  10: one("spanId", "hex"),
  11: one("observedTimeUnixNano", "fixed64"),
  12: one("eventName", "string"),
});
const ScopeLogs = define({ 1: child("scope", Scope), 2: list("logRecords", LogRecord) });
const ResourceLogs = define({ 1: child("resource", Resource), 2: list("scopeLogs", ScopeLogs) });

const NumberDataPoint = define({
  2: one("startTimeUnixNano", "fixed64"),
  3: one("timeUnixNano", "fixed64"),
  4: one("asDouble", "double"),
  6: one("asInt", "sfixed64"),
  7: list("attributes", KeyValue),
});
const HistogramDataPoint = define({
  2: one("startTimeUnixNano", "fixed64"),
  3: one("timeUnixNano", "fixed64"),
  4: one("count", "fixed64"),
  5: one("sum", "double"),
  6: many("bucketCounts", "fixed64"),
  7: many("explicitBounds", "double"),
  9: list("attributes", KeyValue),
  11: one("min", "double"),
  12: one("max", "double"),
});
const Gauge = define({ 1: list("dataPoints", NumberDataPoint) });
const Sum = define({ 1: list("dataPoints", NumberDataPoint), 2: one("aggregationTemporality", "int32"), 3: one("isMonotonic", "bool") });
const Histogram = define({ 1: list("dataPoints", HistogramDataPoint), 2: one("aggregationTemporality", "int32") });
const Metric = define({ 1: one("name", "string"), 2: one("description", "string"), 3: one("unit", "string"), 5: child("gauge", Gauge), 7: child("sum", Sum), 9: child("histogram", Histogram) });
const ScopeMetrics = define({ 1: child("scope", Scope), 2: list("metrics", Metric) });
const ResourceMetrics = define({ 1: child("resource", Resource), 2: list("scopeMetrics", ScopeMetrics) });

const REQUESTS: Record<Signal, Message> = {
  traces: define({ 1: list("resourceSpans", ResourceSpans) }),
  logs: define({ 1: list("resourceLogs", ResourceLogs) }),
  metrics: define({ 1: list("resourceMetrics", ResourceMetrics) }),
};

const VARINT = 0;
const EIGHT_BYTES = 1;
const LENGTH = 2;
const FOUR_BYTES = 5;
const WIRE: Record<Kind, number> = { string: LENGTH, hex: LENGTH, message: LENGTH, bool: VARINT, int32: VARINT, int64: VARINT, double: EIGHT_BYTES, fixed64: EIGHT_BYTES, sfixed64: EIGHT_BYTES };
/** An attribute can hold attributes. Nobody nests this deep, except to overflow the stack. */
const MAX_DEPTH = 100;

/** 64 bits as text. Numbers under 2^53 are exact, the rest go through BigInt. */
function text64(low: number, high: number, signed: boolean) {
  const top = signed ? high | 0 : high >>> 0;
  if (top >= 0 && top < 0x200000) return String(top * 4294967296 + (low >>> 0));
  return ((BigInt(top) << 32n) | BigInt(low >>> 0)).toString();
}

class Reader {
  private at = 0;
  constructor(
    private readonly bytes: Buffer,
    private low = 0,
    private high = 0,
  ) {}

  message(type: Message, end: number, depth: number): Row {
    if (depth > MAX_DEPTH) throw new Error("nested too deep");
    const row: Row = {};
    for (const name of type.lists) row[name] = [];
    while (this.at < end) {
      const tag = this.uint32();
      const wire = tag & 7;
      const field = type.fields[tag >>> 3];
      if (!field) {
        this.skip(wire, end);
      } else if (wire === WIRE[field.kind]) {
        const value = this.value(field, end, depth);
        if (field.many) (row[field.name] as unknown[]).push(value);
        else row[field.name] = value;
      } else if (field.many && wire === LENGTH) {
        // Repeated numbers travel packed: one length, then the values.
        const stop = this.length(end);
        while (this.at < stop) (row[field.name] as unknown[]).push(this.value(field, stop, depth));
      } else {
        this.skip(wire, end);
      }
    }
    if (this.at !== end) throw new Error("a field runs past its message");
    return row;
  }

  private value(field: Field, end: number, depth: number): unknown {
    switch (field.kind) {
      case "message":
        return this.message(field.message!, this.length(end), depth + 1);
      case "string":
      case "hex": {
        const stop = this.length(end);
        const start = this.at;
        this.at = stop;
        return this.bytes.toString(field.kind === "hex" ? "hex" : "utf8", start, stop);
      }
      case "bool":
        this.varint();
        return (this.low | this.high) !== 0;
      case "int32":
        this.varint();
        return this.low | 0;
      case "int64":
        this.varint();
        return text64(this.low, this.high, true);
      case "double": {
        const start = this.advance(8, end);
        return this.bytes.readDoubleLE(start);
      }
      default: {
        const start = this.advance(8, end);
        return text64(this.bytes.readUInt32LE(start), this.bytes.readUInt32LE(start + 4), field.kind === "sfixed64");
      }
    }
  }

  private advance(count: number, end: number) {
    const start = this.at;
    if (count > end - start) throw new Error("the message is cut short");
    this.at = start + count;
    return start;
  }

  /** Reads a length and answers where that many bytes end. */
  private length(end: number) {
    const count = this.uint32();
    if (count > end - this.at) throw new Error("the message is cut short");
    return this.at + count;
  }

  private byte() {
    const value = this.bytes[this.at];
    if (value === undefined) throw new Error("the message is cut short");
    this.at++;
    return value;
  }

  private uint32() {
    const first = this.byte();
    if (first < 128) return first;
    this.at--;
    this.varint();
    return this.low >>> 0;
  }

  private varint() {
    let low = 0;
    let high = 0;
    for (let shift = 0; shift < 70; shift += 7) {
      const byte = this.byte();
      const bits = byte & 127;
      if (shift < 28) low |= bits << shift;
      else if (shift === 28) {
        low |= bits << 28;
        high = bits >>> 4;
      } else high |= bits << (shift - 32);
      if (byte < 128) {
        this.low = low;
        this.high = high;
        return;
      }
    }
    throw new Error("a number is too long");
  }

  private skip(wire: number, end: number) {
    if (wire === VARINT) this.varint();
    else if (wire === EIGHT_BYTES) this.advance(8, end);
    else if (wire === LENGTH) this.at = this.length(end);
    else if (wire === FOUR_BYTES) this.advance(4, end);
    else throw new Error(`unknown wire type ${wire}`);
  }
}

/** Decodes protobuf into the same shape OTLP/JSON has. Throws on anything cut short or malformed. */
export function decodeProtobuf(signal: Signal, bytes: Uint8Array): any {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return new Reader(buffer).message(REQUESTS[signal], buffer.length, 0);
}
