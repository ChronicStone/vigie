import { visit } from "../access/door.ts";
import { projectsFor } from "../access/projects.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { notifyChannels } from "../sending.ts";
import { audit, changed } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { answerLink, linkRequest } from "../state/links.ts";
import { createToken, listTokens, manageable, revokeToken, rotateToken, type Rotation, tokensEnding, type TokenKind, type TokenScope } from "../state/tokens.ts";
import { HttpError, type Actor } from "./http.ts";
import { callsOf } from "./keys-page.ts";

export const keyCalls = (id: string, actor: Actor) => callsOf("token_id", manageable(id, actor).id);
const tokenIn = (id: string) => ({ type: "token", id, name: listTokens().find((token) => token.id === id)?.name });

export function addToken(input: { kind: TokenKind; name: string; scope: TokenScope; project?: string; environment?: string; days?: number | null; sites?: string[]; services?: string[]; perMinute?: number }, actor: Actor) {
  if (!input.name.trim()) throw new HttpError(400, "A token needs a name.");
  const token = createToken(input, actor);
  audit(actor, "Made a key", { target: { type: "token", id: token.id, name: input.name }, permission: "keys:manage", at: { project: input.project ?? DEFAULT_PROJECT, environment: token.environment }, changes: changed({}, { kind: input.kind, scope: input.scope, expires: token.expires ?? undefined, sites: input.sites, services: input.services, perMinute: input.perMinute }) });
  return token;
}

export function renewToken(input: Rotation, actor: Actor) {
  const token = rotateToken(input, actor);
  audit(actor, "Replaced a key", { target: tokenIn(input.id), permission: "keys:manage", changes: changed({ id: input.id }, { id: token.id }) });
  return token;
}

export function dropToken(id: string, actor: Actor) {
  revokeToken(id, actor);
  audit(actor, "Revoked a key", { target: tokenIn(id), permission: "keys:manage" });
  return { ok: true };
}

/** Tells the channels two weeks before a key stops, and again three days before. Each of the two once: `inbox` remembers what was said. */
export async function remindOfTokens(now = Date.now()) {
  for (const { id, name, project, expires, within } of tokensEnding(now)) {
    const day = new Date(expires).toISOString().slice(0, 10);
    const title = `The key ${name} stops working on ${day}`;
    const { changes } = db.query("INSERT OR IGNORE INTO inbox (project_id, at, category, title, dedupe) VALUES (?, ?, 'token', ?, ?)").run(project, now, title, `token:${id}:${expires}:${within}`);
    if (changes) await notifyChannels({ tone: "warning", title, summary: "Replace it in Settings, and give the new one to what uses it.", links: [{ label: "Open keys", url: `${config.publicUrl}/settings/keys` }] }, { project });
  }
}

/** The key an installer gets sends to the first project. */
export const pendingLink = (code: string, actor: Actor) => {
  visit(actor.access, "keys:manage", DEFAULT_PROJECT);
  return { request: linkRequest(code), environments: projectsFor(authDb, actor.access).find(({ id }) => id === DEFAULT_PROJECT)?.environments ?? [] };
};

export function decideLink(input: { code: string; allow: boolean; environment?: string }, actor: Actor) {
  visit(actor.access, "keys:manage", DEFAULT_PROJECT);
  const result = answerLink(input, actor);
  if (!result) throw new HttpError(404, "This code has expired or was already used. Run the installer again.");
  audit(actor, result.allowed ? "Linked an app" : "Refused to link an app", { target: { type: "app", name: result.service }, permission: "keys:manage", at: { project: DEFAULT_PROJECT, environment: result.environment ?? input.environment } });
  return result;
}
