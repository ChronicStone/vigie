import { can } from "../access/can.ts";
import { addCompany, changeCompany, companies, companyNamed, type Company, type CompanyChange, freeId, GOOGLE, googleHere, isGoogle, isOpen, isSameSide, matchPerson, matchSelf, openCompany, peopleToMatch, removeCompany, type Settings, startTry } from "../access/company.ts";
import { RULE_RIGHT, setPolicy } from "../access/policy.ts";
import { justSignedIn } from "../access/sessions.ts";
import { type OrgPolicy, policyOf } from "../access/store.ts";
import { mayUsePrivateAddress } from "../lib/checked-url.ts";
import { HttpError } from "../lib/http-error.ts";
import { rebuildAuth } from "../auth.ts";
import { addressesFor, checkSettings, describeSaml, lookAtSecrets, sealed } from "../auth/company.ts";
import { authDb } from "../state/auth-db.ts";
import { audit, changed, type Comer, type Target } from "../state/audit.ts";
import { type Actor } from "./http.ts";

const permission = "sign-in:manage";
/** Someone signed in, or whoever runs a command on the server. */
type By = Comer & Pick<Actor, "session">;
const target = ({ id, name }: Company): Target => ({ type: "company sign-in", id, name });

/** What the sign-in page offers before anyone is signed in: names, and nothing else. */
export const companiesOpen = () => companies(authDb).filter(isOpen).map(({ id, name }) => ({ id, name }));
export const signInRule = () => policyOf(authDb).signIn;

/** What someone filled in, without what Vigie read at the provider. */
function asGiven(settings: Settings | null): Settings | null {
  if (settings?.kind !== "oidc") return settings;
  const { endpoints: _, ...given } = settings;
  return given;
}

/** The secret never leaves the server: a screen only learns that there is one. */
async function shown({ secret, settings, ...company }: Company) {
  const side = settings?.kind === "saml" ? await describeSaml(settings).then(({ entity, certificates }) => ({ entity, certificates })) : null;
  return { ...company, settings: asGiven(settings), isGoogle: isGoogle(settings), hasSecret: secret !== null, addresses: addressesFor(company), side };
}

export const companySignIns = () => Promise.all(companies(authDb).map(shown));

export async function addCompanySignIn(input: { name: string; kind: Settings["kind"]; domains: string[] }, actor: By) {
  justSignedIn(actor);
  const company = addCompany(authDb, actor, input);
  auditAdded(actor, company);
  return shown(company);
}
const auditAdded = (actor: By, company: Company) => audit(actor, "Added a company sign-in", { target: target(company), permission, changes: changed({}, { kind: company.kind, domains: company.domains }) });

/** What the log says of it. Metadata is long, and its entity says which company it is. */
const noted = ({ settings, ...company }: Company) => ({
  name: company.name,
  domains: company.domains,
  trusts: settings?.kind === "saml" ? new Bun.CryptoHasher("sha256").update(settings.metadata).digest("hex").slice(0, 12) : (settings && `${settings.issuer} as ${settings.clientId}`),
  sendsTo: settings?.kind === "oidc" && settings.endpoints ? [...new Set(Object.values(settings.endpoints).filter((value) => URL.canParse(value)).map((value) => new URL(value).origin))] : undefined,
  emailField: settings?.emailField,
  newcomers: company.newcomers,
  secondFactor: company.secondFactor,
});

export type CompanyInput = Omit<CompanyChange, "secret"> & { id: string; clientSecret?: string };
/**
 * The company's side is read before anything is saved, so a mistake shows here and not on the sign-in page. It is only read
 * when someone sets it up: with other settings, or its secret again. The screen sends every setting with each save, and a
 * new name must neither wait for the provider nor follow what it changed meanwhile.
 */
export async function changeCompanySignIn({ id, clientSecret, ...change }: CompanyInput, actor: By) {
  justSignedIn(actor);
  await lookAtSecrets();
  const known = companyNamed(authDb, id);
  const isSetUp = Boolean(change.settings && (clientSecret || !isSameSide(known.settings, change.settings)));
  const allowPrivate = mayUsePrivateAddress(actor);
  const settings = isSetUp ? await checkSettings(change.settings!, { allowPrivate }) : change.settings;
  const secret = clientSecret ? await sealed(clientSecret, known.secret) : undefined;
  return written(actor, changeCompany(authDb, actor, id, { ...change, ...(settings && { settings }), ...(secret && { secret }), ...(isSetUp && { allowPrivate }) }));
}

async function written(actor: By, { before, after }: ReturnType<typeof changeCompany>) {
  await rebuildAuth();
  audit(actor, "Changed a company sign-in", { target: target(after), permission, changes: { ...changed(noted(before), noted(after)), ...(before.secret !== after.secret && { "client secret": { before: null, after: "a new one" } }) } });
  return shown(after);
}

/** Google asks for this address before it gives a client ID, so it is known before anything is saved. */
export const googleAddress = () => addressesFor({ id: googleHere(authDb)?.id ?? freeId(authDb, "Google"), kind: "oidc" }).callback;

export type GoogleInput = { domains: string[]; clientId: string; clientSecret: string };
/** Google Workspace in one step. There is one Google: doing it again changes that one, and finishes one started on the screen. */
export async function signInWithGoogle({ domains, clientId, clientSecret }: GoogleInput, actor: By) {
  justSignedIn(actor);
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId)) throw new HttpError(400, "A client ID of Google ends in .apps.googleusercontent.com.");
  if (!clientSecret) throw new HttpError(400, "Give the client secret Google shows beside the client ID.");
  await lookAtSecrets();
  const known = googleHere(authDb, clientId);
  const settings = await checkSettings({ kind: "oidc", issuer: GOOGLE, clientId, ...(known?.settings?.emailField && { emailField: known.settings.emailField }) });
  const secret = await sealed(clientSecret, known?.secret);
  // Nothing waits from here on, and all of it is saved or none, so no company is left half made.
  const { added, change } = authDb.transaction(() => {
    const here = googleHere(authDb, clientId);
    const made = here ? null : addCompany(authDb, actor, { name: "Google", kind: "oidc", domains });
    return { added: made, change: changeCompany(authDb, actor, (here ?? made)!.id, { domains, settings, secret }) };
  })();
  if (added) auditAdded(actor, added);
  return written(actor, change);
}

export function openCompanySignIn({ id, open }: { id: string; open: boolean }, actor: Actor) {
  justSignedIn(actor);
  audit(actor, open ? "Opened a company sign-in" : "Closed a company sign-in", { target: target(openCompany(authDb, actor, id, open)), permission });
  return { ok: true };
}

export async function removeCompanySignIn(id: string, actor: Actor) {
  justSignedIn(actor);
  const company = removeCompany(authDb, actor, id);
  await rebuildAuth();
  audit(actor, "Removed a company sign-in", { target: target(company), permission });
  return { ok: true };
}

export const peopleOfCompany = (id: string, actor: Actor) => peopleToMatch(authDb, actor, id);

export function connectPerson({ id, person, email }: { id: string; person: string; email: string }, actor: Actor) {
  justSignedIn(actor);
  matchPerson(authDb, actor, id, person, email);
  audit(actor, "Matched a person with their company", { target: { type: "person", id: person, name: email }, permission, changes: changed({}, { company: id }) });
  return { ok: true };
}

/** Then the screen signs in with the company, and the account is connected when the person comes back. `try`: for whoever sets it up, to come back with. */
export function connectMyself(id: string, actor: Actor) {
  justSignedIn(actor);
  matchSelf(authDb, actor, id);
  audit(actor, "Asked to connect their company account", { target: target(companyNamed(authDb, id)) });
  return { try: can(actor.access, permission) ? startTry(authDb, id) : null };
}

export async function changeSignInRules(change: Partial<OrgPolicy>, actor: Actor) {
  justSignedIn(actor);
  const { before, after } = setPolicy(authDb, actor, change);
  if (before.sessionDays !== after.sessionDays) await rebuildAuth();
  const [rule] = Object.keys(change) as (keyof OrgPolicy)[];
  audit(actor, "Changed the sign-in rules", { permission: rule ? RULE_RIGHT[rule] : permission, changes: changed(before, after) });
  return after;
}
