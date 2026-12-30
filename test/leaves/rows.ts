/** The rows that a server makes of what an app sent: `bun rows.ts <the code of the server> <what was sent>`. In a process of its own, since each version has its own. */
import { join } from "node:path";
import { type Kept } from "./receiver.ts";

const [root, file] = process.argv.slice(2) as [string, string];
const [{ normalizeLogs, normalizeMetrics, normalizeTraces }, { decodeProtobuf }, { eventsOf }] = await Promise.all(["normalize", "proto", "json"].map((name) => import(join(root, `server/ingest/${name}.ts`))));
const read = { traces: normalizeTraces, logs: normalizeLogs, metrics: normalizeMetrics };
const sent = (await Bun.file(file).json()) as (Omit<Kept["sent"][number], "bytes"> & { text: string })[];
const rows = sent.map(({ signal, isText, text }) => {
  const bytes = Uint8Array.fromBase64(text);
  if (signal === "events") return { signal, rows: eventsOf(new TextDecoder().decode(bytes)) };
  return { signal, rows: read[signal](isText ? JSON.parse(new TextDecoder().decode(bytes)) : decodeProtobuf(signal, bytes)) };
});
// Each server gives a row an id of its own.
console.log(JSON.stringify(rows, (key, value: unknown) => (key === "EventId" ? undefined : value)));
process.exit(0);
