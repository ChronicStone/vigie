import { companies } from "../access/company.ts";
import { lookAtSecrets, opened } from "../auth/company.ts";
import { openChannel, unseal } from "../lib/seal.ts";
import { isAgent } from "../triggers/model.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";

/** A secret Vigie keeps and can no longer open. What needs it is off, everything else goes on. */
export type Unreadable = { /** "The sign-in with Google" */ what: string; /** How it works again. */ next: string; kind: "sign-in" | "channel" | "agent" | "github" | "codes"; /** The one it is, alone: "Google". */ name: string; /** Whose they are. For an owner who asks, and never for the output of the server. */ of?: string[] };

const has = (table: string, of = db) => of.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== null;
const canOpen = (sealed: string) => opened(sealed).then(() => true, () => false);

async function lostCompanies(): Promise<Unreadable[]> {
  if (!has("company_sign_in", authDb)) return [];
  await lookAtSecrets();
  return companies(authDb).filter(({ unreadable }) => unreadable).map(({ name }) => ({ what: `The sign-in with ${name}`, next: "enter its client secret again in Settings, Security", kind: "sign-in", name }));
}

function lostChannels(): Unreadable[] {
  if (!has("channels")) return [];
  const all = db.query<{ name: string; kind: string; target: string; secret: string | null }, []>("SELECT name, kind, target, secret FROM channels ORDER BY name").all();
  return all.filter(({ target, secret }) => openChannel(target) === null || (secret && openChannel(secret) === null)).map(({ name, kind }) => (isAgent(kind)
    ? { what: `The agent ${name}`, next: "give its address and its secret again in Alerts, Triggers", kind: "agent" as const, name }
    : { what: `The channel ${name}`, next: "give its address again in Settings, Channels", kind: "channel" as const, name }));
}

function lostGithub(): Unreadable[] {
  const app = has("github_app") ? db.query<{ name: string; key: string }, []>("SELECT name, key FROM github_app").get() : null;
  return app && !unseal("github", app.key) ? [{ what: `GitHub, through ${app.name}`, next: "connect it again in Settings, GitHub", kind: "github", name: app.name }] : [];
}

/** Without theirs, someone is asked for a code that nothing can check: they stay out, and are never let in without it. */
async function lostApps(): Promise<Unreadable[]> {
  if (!has("twoFactor", authDb)) return [];
  const all = authDb.query<{ email: string; secret: string }, []>("SELECT u.email, t.secret FROM twoFactor t JOIN user u ON u.id = t.userId ORDER BY u.email").all();
  const lost = (await Promise.all(all.map(async ({ email, secret }) => ((await canOpen(secret)) ? [] : [email])))).flat();
  return lost.length ? [{ what: `The authenticator app of ${lost.length === 1 ? "one person" : `${lost.length} people`}`, next: "let an owner in with: vigie access recover --drop-two-factor", kind: "codes", name: `${lost.length} authenticator app${lost.length === 1 ? "" : "s"}`, of: lost }] : [];
}

/** Every secret kept for later, tried. They are sealed with the server's own: with another one, none opens. */
export const unreadableSecrets = async (): Promise<Unreadable[]> => [...(await lostCompanies()), ...lostChannels(), ...lostGithub(), ...(await lostApps())];
/** One line each, in the logs of the server as it starts and in `vigie doctor`. */
export const saysOf = ({ what, next }: Unreadable) => `${what} is off: its secret cannot be read. Put back the BETTER_AUTH_SECRET of before, or ${next}.`;

/** What agents' tokens are signed with. One that cannot be opened signs nothing more: without it, the library makes another. */
export async function forgetLostSigningKeys() {
  if (!has("jwks", authDb)) return;
  for (const { id, privateKey } of authDb.query<{ id: string; privateKey: string }, []>("SELECT id, privateKey FROM jwks").all())
    if (!(await canOpen(JSON.parse(privateKey) as string))) authDb.query("DELETE FROM jwks WHERE id = ?").run(id);
}
