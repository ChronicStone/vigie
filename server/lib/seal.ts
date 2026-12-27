import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { serverSecret } from "../auth/secret.ts";

/** For a secret Vigie has to read again: a copy of its database is no use without the server's own secret. What was sealed for one thing does not open as another. */
const lock = (use: string) => createHash("sha256").update(`${use}|${serverSecret()}`).digest();

export function seal(use: string, text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", lock(use), iv);
  const body = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

/** Null when the server's secret is no longer the one it was sealed with. */
export function unseal(use: string, sealed: string) {
  try {
    const bytes = Buffer.from(sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", lock(use), bytes.subarray(0, 12)).setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

const SEALED = "sealed:";
/** The address of a channel and what signs its messages. Whoever has a Slack address can write there. */
export const sealChannel = (text: string) => SEALED + seal("channel", text);
export const openChannel = (kept: string) => (kept.startsWith(SEALED) ? unseal("channel", kept.slice(SEALED.length)) : kept);
/** What a person's app gave them when they signed in: whoever has it acts there as them. */
export const sealAppToken = (text: string) => (text.startsWith(SEALED) ? text : SEALED + seal("app-token", text));
export const openAppToken = (kept: string) => (kept.startsWith(SEALED) ? unseal("app-token", kept.slice(SEALED.length)) : kept);
