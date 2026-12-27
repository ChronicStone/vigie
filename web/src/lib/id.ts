/** A new id. A browser has no `crypto.randomUUID` where Vigie is served in plain http, as on a server of one's own: this is the same, from what it has everywhere. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  return Array.from(bytes, (byte, i) => `${i === 4 || i === 6 || i === 8 || i === 10 ? "-" : ""}${byte.toString(16).padStart(2, "0")}`).join("");
}
