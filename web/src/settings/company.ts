import { ownNames } from "../../../server/lib/own-names.ts";
import type { securityPageFn } from "../fns/settings.ts";

export type Security = Awaited<ReturnType<typeof securityPageFn>>;
export type Company = Security["companies"][number];

/** What somebody chooses first: it decides what the form asks. */
export type Provider = "google" | "oidc" | "saml";
export const providerOf = ({ isGoogle, kind }: Pick<Company, "isGoogle" | "kind">): Provider => (isGoogle ? "google" : kind);

/** What came of the last try, in a word. */
const TRIED: Record<string, string> = ownNames({ personal_account: "Personal account", other_workspace: "Other Workspace", unverified_email: "Not verified", other_domain: "Other domain", not_open: "Not an owner", access_denied: "Refused" });
export const triedOf = (code: string | null) => (code === null ? "Works" : (TRIED[code] ?? "Failed"));

/** What Vigie kept was sealed with another secret of the server. Said the same for a company, a channel, GitHub and an agent. */
export const UNREADABLE = "Secret unreadable";
