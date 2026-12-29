import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import type { OrgPolicy } from "@server/access/store.ts";
import type { Ending } from "@server/api/security-page.ts";
import { changeAgentRulesFn, securityPageFn } from "../fns/settings.ts";
import { changeSignInRulesFn, openCompanySignInFn } from "../fns/sign-in.ts";
import { Answer, AtFoot, Block, Button, Endings, Hole, type Kind, Measure, MenuItem, Pad, Parts, PixelIcon, Select, Setting, Sheet, Tag, type ThingProps, Things, Tiles, usePlan, Who } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { Go } from "../lib/go.tsx";
import { count } from "../lib/say.ts";
import { useDo } from "../settings/again.tsx";
import { ChooseProvider, CompanyDialog, ConnectGoogle, FixedCompany, isProven, NewCompany } from "../settings/company-dialog.tsx";
import { UNREADABLE, type Company, type Provider, type Security } from "../settings/company.ts";
import css from "../settings/form.module.css";
import { FormDialog } from "../settings/form.tsx";
import { counted, date, longFor } from "../settings/words.ts";

const search = z.object({
  /** The company that is open. */
  company: z.string().optional().catch(undefined),
  /** What a company answered when it did not work. */
  error: z.string().optional().catch(undefined),
  error_description: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/settings/security")({ validateSearch: search, component: SecurityPage });

function SecurityPage() {
  const asked = useFn(securityPageFn, undefined, { refetchInterval: false });
  const plan = usePlan("security", asked.data && planOf(asked.data), { grace: true, sharing: true });
  const page = (data?: Security) => (
    <>
      <Sheet beside><Parts><SignIn data={data} /></Parts><Parts><TwoFactor data={data} plan={plan} /></Parts></Sheet>
      <Sheet><Sessions data={data} /><Agents data={data} /><Copies data={data} plan={plan} /><Keys data={data} /></Sheet>
    </>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** Which of its choices the page has. */
const planOf = ({ rules }: Security) => ({ grace: rules.twoFactor !== "optional", sharing: rules.sharing !== "off" });
interface Asked { data: Security | undefined }
interface Planned extends Asked { plan: ReturnType<typeof planOf> }

/** Why nobody comes in through it, when that is so. */
const stateOf = ({ enabled, unreadable, settings, tried, provenAt }: Company) => {
  if (unreadable) return { says: UNREADABLE, isWrong: true };
  if (enabled) return null;
  if (tried?.code && tried.at > (provenAt ?? 0)) return { says: "Did not work", isWrong: true };
  return { says: !settings ? "Not filled in" : provenAt === null ? "Not tried yet" : "Off", isWrong: false };
};

/** A way in: one that the server sets, a company, or the password. */
type Way = { id: string; is: "fixed"; one: NonNullable<Security["fixed"]> } | { id: string; is: "company"; one: Company } | { id: string; is: "password"; who: Security["password"] };
const waysOf = ({ fixed, companies, password }: Security): Way[] => [...(fixed ? [{ id: "fixed", is: "fixed" as const, one: fixed }] : []), ...companies.map((one) => ({ id: one.id, is: "company" as const, one })), { id: "password", is: "password", who: password }];
const whoOf = (who: Security["password"]) => { const names = who.map(({ name }) => name); return { end: names.length > 0 && <Who names={names} most={4} />, phone: names.length > 0 && <Who names={names} most={1} /> }; };

function SignIn({ data }: Asked) {
  const { at: { company: at, error, error_description: why }, step } = useAddress(Route);
  const show = (company: string | undefined) => step({ company, error: undefined, error_description: undefined });
  const [adds, setAdds] = useState<Provider | "choose" | null>(null);
  const [opened, setOpened] = useState<"password" | "fixed" | null>(null);
  const turn = useDo(openCompanySignInFn);
  const now = useNow();
  const company = data?.companies.find(({ id }) => id === at);
  const close = () => { setAdds(null); setOpened(null); };
  const made = (id: string) => { setAdds(null); show(id); };
  // There is one Google here: choosing it again opens it.
  const google = data?.companies.find(({ isGoogle }) => isGoogle);
  const ways = data && waysOf(data);
  const thing = (way: Way): ThingProps => {
    if (way.is === "company") {
      const { id, name, domains, enabled, unreadable, who } = way.one;
      const [state, { end, phone }, under] = [stateOf(way.one), whoOf(who), <span key="at" title={domains.join(", ")}>{domains.join(", ")}</span>];
      return {
        icon: "company", name, under, end, open: () => show(id), phone: { end: phone },
        tone: state ? (state.isWrong ? "wrong" : "quiet") : undefined, tag: state && <Tag tone={state.isWrong ? "bad" : "quiet"}>{state.says}</Tag>,
        menu: <><MenuItem onSelect={() => show(id)}>Open</MenuItem>{enabled && !unreadable ? <MenuItem onSelect={() => turn.run({ id, open: false })}>Turn off</MenuItem> : isProven(way.one, now) && !unreadable && <MenuItem onSelect={() => turn.run({ id, open: true })}>Turn on</MenuItem>}</>,
      };
    }
    const { end, phone } = whoOf(way.is === "fixed" ? way.one.who : way.who);
    const open = () => setOpened(way.is);
    if (way.is === "fixed") return { icon: "company", name: way.one.name, under: "Set on the server", end, phone: { end: phone }, open, menu: <MenuItem onSelect={open}>Open</MenuItem> };
    return { icon: "key", name: "Password", under: `${counted(way.who.length, "person", "people")}${data!.rules.signIn === "company-only" ? ", owners only" : ""}`, end, phone: { end: phone }, open, menu: <MenuItem onSelect={open}>Who may use one</MenuItem> };
  };
  const refusal = turn.wrong && <p className={css.refused} role="alert">{turn.wrong}</p>;
  return (
    <Block kind="key" title="Sign-in" actions={<Button onClick={() => setAdds("choose")}>Add a company</Button>} footer={refusal} ruled>
      <Things label="Ways in" rows={ways} rowId={({ id }) => id} icon="company" large height={ways && ways.length > 3 ? undefined : 86} thing={thing} />
      {adds === "choose" && <ChooseProvider onClose={close} onChoose={(provider) => (provider === "google" && google ? made(google.id) : setAdds(provider))} />}
      {data && adds === "google" && <ConnectGoogle address={data.googleAddress!} onClose={close} onSaved={() => {}} />}
      {(adds === "oidc" || adds === "saml") && <NewCompany kind={adds} onClose={close} onMade={made} />}
      {data && company && <CompanyDialog key={company.id} company={company} data={data} failed={why ?? error} onClose={() => show(undefined)} />}
      {data && opened === "password" && <Password data={data} onClose={close} />}
      {data?.fixed && opened === "fixed" && <FixedCompany fixed={data.fixed} onClose={close} />}
      {turn.again}
    </Block>
  );
}

/** Closing it signs people out, so the server wants a company that was just tried and an owner who can still get in. */
function Password({ data: { rules, password }, onClose }: { data: Security; onClose: () => void }) {
  const [signIn, setSignIn] = useState(rules.signIn);
  const change = useDo(changeSignInRulesFn);
  const save = () => (signIn === rules.signIn ? onClose() : change.run({ signIn }, onClose));
  return (
    <>
      <FormDialog title="Password" mark={<PixelIcon kind="key" size={18} plain />} save="Save" working={change.working} wrong={change.wrong} onSave={save} onClose={onClose}>
        <Select label="Who may sign in with one" options={[{ value: "any", label: "Everyone" }, { value: "company-only", label: "Owners with two-factor" }]} value={signIn} onChange={setSignIn} hint={signIn === "company-only" && rules.signIn === "any" ? "Everyone else is signed out now, and comes back through the company." : undefined} />
        <div className={css.shown}><span>{counted(password.length, "person", "people")}</span><ul className={css.people}>{password.map(({ id, name }) => <li key={id}><Go to="/settings/people" search={{ person: id }}>{name}</Go></li>)}</ul></div>
      </FormDialog>
      {change.again}
    </>
  );
}

const NO_LIMIT = "0";
/** The usual lengths, and the one in use when it is another. */
function lengths(days: readonly number[], now: number | null, none?: string) {
  const all = [...new Set([...days, ...(now === null ? [] : [now])])].toSorted((a, b) => a - b);
  return [...all.map((n) => ({ value: String(n), label: n === 0 ? "None" : longFor(n) })), ...(none ? [{ value: NO_LIMIT, label: none }] : [])];
}

/** Its words are known, and what is chosen is not yet. */
const ToChoose = ({ label }: { label: string }) => <Select label={label} options={[]} value="" onChange={() => {}} disabled />;

/** In a line of six, those who have none before the others. */
const TILES = 6;
function TwoFactor({ data, plan }: Planned) {
  const change = useDo(changeSignInRulesFn);
  const people = data?.secondFactors;
  const missing = people?.filter(({ has }) => !has) ?? [];
  const having = people?.filter(({ has }) => has) ?? [];
  const isCut = people !== undefined && people.length > TILES;
  const [late, well] = [missing.slice(0, isCut ? TILES - 1 : TILES), isCut ? having.slice(0, Math.max(0, TILES - 1 - missing.length)) : having];
  const rest = isCut ? people.length - late.length - well.length : 0;
  // Without a rule nobody is late: then the page of people has no such list.
  const isAsked = data?.rules.twoFactor !== "optional";
  const all = { to: "/settings/people", search: missing.length && isAsked ? { only: "no-two-factor" } : undefined };
  return (
    <Block kind="lock" title="Two-factor">
      <Measure main value={people && having.length} label={people && <Go {...all}>{`of ${counted(people.length, "person", "people")}`}</Go>} />
      <Tiles label="Who has two-factor" people={people && [...well, ...late].map(({ id, name, has }) => ({ id, name, lacks: has ? undefined : isAsked ? "late" : "still", open: <Go to={`/settings/people/${id}`} /> }))} more={rest > 0 ? <Go {...all}>{`+${rest}`}</Go> : undefined} />
      {change.wrong && <Pad><p className={css.refused} role="alert">{change.wrong}</p></Pad>}
      <AtFoot beside>
        {!data ? <ToChoose label="Required for" /> : <Select label="Required for" options={[{ value: "optional", label: "Nobody" }, { value: "admins", label: "Admins" }, { value: "everyone", label: "Everyone" }]} value={data.rules.twoFactor} onChange={(twoFactor) => change.run({ twoFactor })} disabled={change.working} />}
        {plan.grace && (!data ? <ToChoose label="Time to set it up" /> : <Select label="Time to set it up" options={lengths([0, 7, 14, 30], data.rules.twoFactorGraceDays)} value={String(data.rules.twoFactorGraceDays)} onChange={(days) => change.run({ twoFactorGraceDays: Number(days) })} disabled={change.working} />)}
      </AtFoot>
      {change.again}
    </Block>
  );
}

const MAY = { off: "Nothing", read: "Read", write: "Read and change" } as const;
const OPEN = { off: "Nobody opens", team: "The team opens", anyone: "Anyone opens" } as const;
const optionsOf = <Value extends string>(words: Record<Value, string>) => (Object.entries(words) as [Value, string][]).map(([value, label]) => ({ value, label }));
const BOX = <Hole w={160} as="control" />;

const lifeOf = ({ id, name, from, to }: Ending, now: number) => ({ id, name, spent: to === null ? null : (now - from) / (to - from), ends: to === null ? "Never" : date(to) });
/** One kind of thing that opens a door: how many there are, the ones that end first, and how long they may last. */
function Door({ kind, title, door, to, none, wrong, children }: { kind: Kind; title: string; door: { n: number; next: readonly Ending[] } | undefined; /** Its own page. */ to?: string; none: string; wrong?: string; children: React.ReactNode }) {
  const now = useNow();
  const rest = door ? door.n - door.next.length : 0;
  const more = rest > 0 && (to ? <Go to={to}>{`${count(rest)} more`}</Go> : `${count(rest)} more`);
  return (
    <Block span={3} kind={kind} title={title} link={to ? <Go to={to} /> : undefined} actions={<span><b>{door ? count(door.n) : <Hole w={8} />}</b></span>}>
      <Endings label={`${title} that end first`} rows={door?.next.map((one) => lifeOf(one, now))} more={more} none={none} />
      {wrong && <Pad><p className={css.refused} role="alert">{wrong}</p></Pad>}
      <AtFoot>{children}</AtFoot>
    </Block>
  );
}

/** How long one of the rules lets a door stay open. */
function EndsAfter({ data, change, of, name, days, none }: Asked & { change: ReturnType<typeof useDo<typeof changeSignInRulesFn>>; of: "sessionDays" | "shareMaxDays" | "tokenMaxDays"; name: string; days: readonly number[]; none?: string }) {
  const put = (value: string) => change.run({ [of]: value === NO_LIMIT ? null : Number(value) } as Partial<OrgPolicy>);
  return <Setting quiet name="Ends after">{!data ? BOX : <Select label={`${name} end after`} hideLabel options={lengths(days, data.rules[of], none)} value={String(data.rules[of] ?? NO_LIMIT)} onChange={put} disabled={change.working} />}</Setting>;
}

function Sessions({ data }: Asked) {
  const change = useDo(changeSignInRulesFn);
  return <Door kind="browser" title="Sessions" door={data?.doors.sessions} none="Nobody is signed in" wrong={change.wrong}><EndsAfter data={data} change={change} of="sessionDays" name="Sessions" days={[1, 7, 14, 30]} />{change.again}</Door>;
}

function Agents({ data }: Asked) {
  const change = useDo(changeAgentRulesFn);
  const { rules, server = null, mayAgents } = data ?? {};
  return (
    <Door kind="agent" title="Agents" door={data?.doors.agents} to="/settings/agents" none="No agent" wrong={change.wrong}>
      <Setting quiet name="May">{!rules ? BOX : server !== null ? <span title="Set on the server">{MAY[server]}</span> : mayAgents ? <Select label="Agents may" hideLabel options={optionsOf(MAY)} value={rules.agents} onChange={(agents) => change.run({ agents })} disabled={change.working} /> : MAY[rules.agents]}</Setting>
      <Setting quiet name="Ends after">{!rules ? BOX : mayAgents ? <Select label="Agents end after" hideLabel options={lengths([7, 30, 90], rules.agentMaxDays)} value={String(rules.agentMaxDays)} onChange={(days) => change.run({ agentMaxDays: Number(days) })} disabled={change.working} /> : longFor(rules.agentMaxDays)}</Setting>
      {change.again}
    </Door>
  );
}

function Copies({ data, plan }: Planned) {
  const change = useDo(changeSignInRulesFn);
  return (
    <Door kind="copies" title="Shared copies" door={data?.doors.copies} to="/settings/privacy" none="No shared copy" wrong={change.wrong}>
      <Setting quiet name="May">{!data ? BOX : <Select label="Shared copies" hideLabel options={optionsOf(OPEN)} value={data.rules.sharing} onChange={(sharing) => change.run({ sharing })} disabled={change.working} />}</Setting>
      {plan.sharing && <EndsAfter data={data} change={change} of="shareMaxDays" name="Shared copies" days={[7, 30, 90]} />}
      {change.again}
    </Door>
  );
}

function Keys({ data }: Asked) {
  const change = useDo(changeSignInRulesFn);
  return <Door kind="key" title="Keys" door={data?.doors.keys} to="/settings/keys" none="No key" wrong={change.wrong}><EndsAfter data={data} change={change} of="tokenMaxDays" name="Keys" days={[90, 365]} none="Never" />{change.again}</Door>;
}
