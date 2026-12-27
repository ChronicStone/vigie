import { localAccess } from "../access/can.ts";
import { setRole } from "../access/grants.ts";
import { forgetSecondFactor, invite, isDisabled, setDisabled } from "../access/people.ts";
import { hasWayBack, setPolicy } from "../access/policy.ts";
import { OWNER } from "../access/roles.ts";
import { owners, policyOf } from "../access/store.ts";
import { EVERYWHERE } from "../access/types.ts";
import { passwordLink } from "../auth.ts";
import { config } from "../config.ts";
import { audit, changed, type Comer } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";

/** Whoever runs commands on the server already holds its files, so this asks for nothing else. It is written down. */
export const onTheServer: Comer = { name: "Someone on the server", access: localAccess(), through: "command line" };

export type Recovery = { /** Who gets in. Without one, the only owner there is. */ email?: string; /** Lets people sign in with a password again when only the company was allowed. */ allowPasswords?: boolean; /** For an owner who lost their second factor. */ dropTwoFactor?: boolean };
/** A link that makes someone an owner who can sign in, once. `did` says what else it took. */
export async function recoverOwner({ email, allowPasswords = false, dropTwoFactor = false }: Recovery): Promise<{ email: string; url: string; did: string[] }> {
  const known = authDb.query<{ id: string; email: string }, [string]>("SELECT id, email FROM user WHERE id = ?1 OR email = ?1");
  const all = owners(authDb).map((id) => known.get(id)!);
  const wanted = email?.trim().toLowerCase() ?? (all.length === 1 ? all[0]!.email : undefined);
  if (!wanted) throw new Error(all.length ? `Say who: --email. The owners are ${all.map((owner) => owner.email).join(", ")}.` : "There is no owner. Say who becomes one: --email you@example.com");
  if (!/^[^@\s]+@[^@\s]+$/.test(wanted)) throw new Error(`"${wanted}" is not an e-mail address.`);
  const person = known.get(wanted);

  const comesBack = person && !dropTwoFactor && hasWayBack(authDb, person.id);
  if (policyOf(authDb).signIn === "company-only" && !allowPasswords && !comesBack) throw new Error("Everyone signs in with the company here, so a password would not open anything. Add --allow-passwords to let passwords in again.");

  const did: string[] = [];
  const target = { type: "person", id: person?.id, name: wanted };
  if (allowPasswords && policyOf(authDb).signIn === "company-only") {
    const { before, after } = setPolicy(authDb, onTheServer, { signIn: "any" });
    audit(onTheServer, "Changed the sign-in rules", { permission: "sign-in:manage", changes: changed({ signIn: before.signIn }, { signIn: after.signIn }) });
    did.push("Passwords are allowed again, for everyone");
  }
  if (!person) {
    const link = invite(authDb, onTheServer, wanted, { role: OWNER, on: EVERYWHERE });
    audit(onTheServer, "Made a link for an owner", { target, permission: "owners:manage" });
    return { email: wanted, url: `${config.publicUrl}/login?invite=${link}`, did };
  }
  if (isDisabled(authDb, person.id)) {
    setDisabled(authDb, onTheServer, person.id, false);
    did.push("Their account is on again");
  }
  if (!owners(authDb).includes(person.id)) {
    setRole(authDb, onTheServer, person.id, { role: OWNER, on: EVERYWHERE });
    did.push("They are an owner now");
  }
  if (dropTwoFactor) {
    forgetSecondFactor(authDb, person.id);
    did.push("Two-factor is off for them");
  }
  const url = await passwordLink(onTheServer, person.id);
  audit(onTheServer, "Made a link for an owner", { target, permission: "owners:manage", ...(did.length && { reason: did.join(". ") }) });
  return { email: wanted, url, did };
}
