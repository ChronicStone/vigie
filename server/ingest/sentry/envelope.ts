// From Loglane (MIT), see THIRD_PARTY_NOTICES.md.
export type Json = Record<string, unknown>;

export interface EnvelopeItem {
  type: string;
  payload: Json;
}

const NEWLINE = 10;

function parseObject(bytes: Uint8Array): Json | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

/** What Vigie keeps. The SDKs also send sessions, replays, profiles and reports about themselves, which are passed over. */
export const STORED_ITEMS: ReadonlySet<string> = new Set(["event", "transaction", "span", "log", "check_in"]);

// An envelope is a line of JSON, then each item as a line of JSON and its payload. A payload is as long as its header's
// `length` says, in bytes, or ends at the next newline. Null when the bytes are not an envelope.
export function parseEnvelope(bytes: Uint8Array): { header: Json; items: EnvelopeItem[]; unreadable: number } | null {
  let at = 0;
  const line = () => {
    const newline = bytes.indexOf(NEWLINE, at);
    const end = newline < 0 ? bytes.length : newline;
    const slice = bytes.subarray(at, end);
    at = end + 1;
    return slice;
  };
  const header = parseObject(line());
  if (!header) return null;
  const items: EnvelopeItem[] = [];
  let unreadable = 0;
  while (at < bytes.length) {
    const head = line();
    if (!head.length) continue;
    const item = parseObject(head);
    // Without its header, where the item ends is unknown, and so is where the next one starts.
    if (!item) return { header, items, unreadable: unreadable + 1 };
    let payload: Uint8Array;
    if (typeof item.length === "number" && item.length >= 0) {
      payload = bytes.subarray(at, at + item.length);
      at += item.length + 1;
    } else payload = line();
    if (typeof item.type !== "string" || !STORED_ITEMS.has(item.type)) continue;
    const parsed = parseObject(payload);
    if (parsed) items.push({ type: item.type, payload: parsed });
    else unreadable++;
  }
  return { header, items, unreadable };
}
