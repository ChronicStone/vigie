import { queryOptions } from "@tanstack/react-query";
import { pathOf } from "../../../server/lib/path-of.ts";

/** What the sign-in page knows before anyone is in. */
export interface Before {
  actor: { name: string } | null;
  /** Who can give access, when this person is in and has none. */
  ask: { name: string; email: string }[] | null;
  /** The day a rule wants their second factor by. Past it, nothing opens until it is on. */
  twoFactorBy?: number | null;
  mode: "local" | "server";
  needsSetup: boolean;
  oidc: boolean;
  oidcName: string;
  companies: { id: string; name: string }[];
  signIn: "any" | "company-only";
  allowSignup: boolean;
  mail?: boolean;
}
export async function readBefore() {
  const response = await fetch("/api/session").catch(() => null);
  if (!response?.ok) throw new Error("Vigie does not answer");
  return (await response.json()) as Before;
}
export const beforeQuery = queryOptions({ queryKey: ["before-sign-in"], queryFn: readBefore, staleTime: 0 });

export const isLate = ({ twoFactorBy }: Pick<Before, "twoFactorBy">, now: number) => Boolean(twoFactorBy && twoFactorBy <= now);

/** The library's words for what people meet most often, in ours. */
const SAID: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "Wrong e-mail or password",
  INVALID_PASSWORD: "Wrong password",
  INVALID_CODE: "Wrong code",
  INVALID_BACKUP_CODE: "Wrong recovery code",
  INVALID_TOKEN: "This link has expired or was used. Ask for a new one.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "This e-mail has an account already",
};

export async function signIn(path: string, body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(`/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }).catch(() => null);
  if (!response) throw new Error("Vigie does not answer");
  const answer = (await response.json().catch(() => ({}))) as { code?: string; message?: string; url?: string; twoFactorRedirect?: boolean; totpURI?: string; backupCodes?: string[] };
  if (response.ok) return answer;
  if (response.status === 429 && answer.code !== "TOO_MANY_PASSWORDS") throw new Error("Too many tries. Wait a minute.");
  throw new Error(SAID[answer.code ?? ""] ?? answer.message ?? "Sign-in did not go through. Try again.");
}

/** Only an address of this server: a link to the sign-in page must not send people elsewhere. */
export function inside(next: string | undefined) {
  if (!next || !URL.canParse(next, location.origin)) return "/";
  const page = new URL(next, location.origin);
  return page.origin === location.origin ? pathOf(page) : "/";
}
