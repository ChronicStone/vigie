import { type BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { noteProof } from "../access/company.ts";
import { accessOfPerson, owners, policyOf } from "../access/store.ts";
import { canSendMail, sendMail } from "../lib/mail.ts";
import { authDb } from "../state/auth-db.ts";
import { audit, auditStranger, type Comer } from "../state/audit.ts";

type User = { id: string; name: string; email: string };
const comer = (user: User): Comer => ({ name: user.name || user.email, access: accessOfPerson(authDb, user.id), through: "app" });

/** What a new session on each of these paths means. Elsewhere it only replaces the one they had. */
const ARRIVALS = [
  { starts: "/sign-in/", says: "Signed in" },
  { starts: "/two-factor/verify-", says: "Signed in" },
  { starts: "/sso/callback/", says: "Signed in" },
  { starts: "/sso/saml2/sp/acs/", says: "Signed in" },
  { starts: "/callback/", says: "Signed in" },
  { starts: "/oauth2/callback/", says: "Signed in" },
  { starts: "/sign-up/", says: "Created their account" },
];
/** What someone does to their own way in, when it worked. */
const OWN: Record<string, string> = { "/change-password": "Changed their password", "/two-factor/disable": "Turned off two-factor", "/two-factor/generate-backup-codes": "Made new recovery codes" };
const companyOf = ({ path, params }: { path?: string; params?: Record<string, string | undefined> }) => (path?.startsWith("/sso/") ? params?.providerId : undefined);
export const arrivalAt = (path = "") => ARRIVALS.find(({ starts }) => path.startsWith(starts));
/** These answer with an error that is a redirect when they worked. */
const wentWrong = (returned: unknown) => isAPIError(returned) && returned.statusCode >= 400;

/** A company sends people back whatever happened, with what went wrong in the address. */
function refusalFrom(headers: Headers | undefined) {
  const to = headers?.get("location");
  const params = to && URL.canParse(to, "http://here") ? new URL(to, "http://here").searchParams : null;
  return params?.get("error_description") ?? params?.get("error") ?? null;
}

/** Everyone signs in through their company, and an owner just came in with a password. Every owner hears of it. */
async function tellOwners(user: User) {
  if (!canSendMail()) return;
  const emails = owners(authDb).map((id) => authDb.query<{ email: string }, [string]>("SELECT email FROM user WHERE id = ?").get(id)!.email);
  const text = `${user.name || user.email} signed in to Vigie with a password, although everyone signs in through the company. Owners can, for the day the company's sign-in is down.\n\nIf nobody expected it, open the audit log and end their sessions.`;
  await Promise.all(emails.map((to) => sendMail({ to, subject: "An owner signed in to Vigie with a password", text })));
}

function recordArrival(user: User, says: string, company: string | undefined) {
  if (company) noteProof(authDb, company, user.id);
  const isWayBack = !company && policyOf(authDb).signIn === "company-only";
  audit(comer(user), isWayBack ? "Signed in with a password, past the company" : says, company ? { target: { type: "company sign-in", id: company } } : {});
  if (isWayBack) tellOwners(user).catch((error: Error) => console.error("Could not e-mail the owners:", error.message));
}

export const recordNewPassword = (user: User) => audit(comer(user), "Chose a new password", { target: { type: "person", id: user.id, name: user.email } });

/** A link sent before somebody chose a password would change it again, for whoever finds it in an old mail. */
export const endPasswordLinks = (user: string) => void authDb.query("DELETE FROM verification WHERE identifier LIKE 'reset-password:%' AND value = ?").run(user);

/** Writes sign-ins to the audit log. Goes after two-factor in the list of plugins, which takes the session away until the code is right. */
export const signInLog = {
  id: "vigie-sign-in-log",
  hooks: {
    before: [
      {
        matcher: ({ path }) => path === "/sign-out",
        handler: createAuthMiddleware(async (ctx) => {
          const session = await getSessionFromCtx(ctx);
          if (session) audit(comer(session.user), "Signed out");
        }),
      },
    ],
    after: [
      {
        matcher: ({ path }) => Object.hasOwn(OWN, path ?? ""),
        handler: createAuthMiddleware(async (ctx) => {
          const { session, returned } = ctx.context;
          if (!session || wentWrong(returned)) return;
          if (ctx.path === "/change-password") endPasswordLinks(session.user.id);
          audit(comer(session.user), OWN[ctx.path]!);
        }),
      },
      {
        matcher: ({ path }) => arrivalAt(path) !== undefined,
        handler: createAuthMiddleware(async (ctx) => {
          const { newSession, session, returned } = ctx.context;
          if (newSession) {
            // With a session already, a right code turns two-factor on.
            const turnsOn = session && ctx.path.startsWith("/two-factor/");
            if (turnsOn) return audit(comer(newSession.user), "Turned on two-factor");
            return recordArrival(newSession.user, arrivalAt(ctx.path)!.says, companyOf(ctx));
          }
          const refused = companyOf(ctx) && refusalFrom(isAPIError(returned) ? new Headers(returned.headers) : ctx.context.responseHeaders);
          if (refused) return auditStranger("Someone", "Tried to sign in", { target: { type: "company sign-in", id: companyOf(ctx) }, result: "failed", reason: refused });
          if (!wentWrong(returned)) return;
          const email: unknown = ctx.body?.email;
          auditStranger(typeof email === "string" ? email.slice(0, 200) : "Someone", ctx.path.startsWith("/sign-up/") ? "Tried to create an account" : "Tried to sign in", { result: "failed", reason: (returned as Error).message });
        }),
      },
    ],
  },
} satisfies BetterAuthPlugin;
