/**
 * Vigie's own server, without telemetry: accounts, sign-in and settings need no ClickHouse. The built app only carries the
 * functions a page uses, so POST /ask runs one of these as whoever asks, behind the same check.
 */
import { actorOf, auth, authDb, rebuildAuth, setupCode } from "../../server/auth.ts";
import { knowCommandLine } from "../../server/auth/command-line.ts";
import { handleApp } from "../../server/app.ts";
import { asCaller } from "../../server/api/caller.ts";
import * as company from "../../server/api/company.ts";
import { type Actor, HttpError } from "../../server/api/http.ts";
import * as sessions from "../../server/api/sessions.ts";
import * as people from "../../server/api/people-admin.ts";
import * as peoplePages from "../../server/api/people-page.ts";
import * as settings from "../../server/api/settings.ts";
import { config } from "../../server/config.ts";
import { startAccounts } from "./new-server.ts";

const functions: Record<string, unknown> = { ...company, ...sessions, ...people, ...peoplePages, ...settings };

async function ask(request: Request) {
  const { name, data } = (await request.json()) as { name: string; data?: unknown };
  const actor = await actorOf(request, { allowLate: true });
  if (!actor) return Response.json({ refused: "Sign in first." });
  try {
    const run = functions[name] as (...input: unknown[]) => unknown;
    return Response.json({ answer: (await asCaller(actor, null, () => run(...(data === undefined ? [actor] : [data, actor]) satisfies [...unknown[], Actor]))) ?? null });
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ refused: error.text });
    throw error;
  }
}

await startAccounts();
await rebuildAuth();
await auth.$context;
knowCommandLine(authDb);
setupCode();
Bun.serve({ port: config.uiPort, hostname: "127.0.0.1", fetch: (request) => (new URL(request.url).pathname === "/ask" ? ask(request) : handleApp(request, "127.0.0.1")) });
console.log("ready");
