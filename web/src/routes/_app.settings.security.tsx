import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import type { OrgPolicy } from "@server/access/store.ts";
import { changeAgentRulesFn, securityPageFn } from "../fns/settings.ts";
import { changeSignInRulesFn } from "../fns/sign-in.ts";
import { Answer, Block, Button, Card, Hole, Opens, Parts, PixelIcon, Rows, Segmented, Select, Sheet, Tag, Value, usePlan, type Column } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import { count } from "../lib/say.ts";
import { useDo } from "../settings/again.tsx";
import { ChooseProvider, CompanyDialog, ConnectGoogle, FixedCompany, markOf, NewCompany } from "../settings/company-dialog.tsx";
import { providerOf, UNREADABLE, type Company, type Provider, type Security } from "../settings/company.ts";
import css from "../settings/form.module.css";
import { FormDialog } from "../settings/form.tsx";
import { Choice, Chosen, STILL, ToCome } from "../settings/to-come.tsx";
import { counted, longFor } from "../settings/words.ts";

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
  const plan = usePlan("security", asked.data && planOf(asked.data), { companies: 0, onlyOwners: false, grace: false, missing: false, sharing: true });
  const page = (data?: Security) => <Sheet><Parts span={8}><SignIn data={data} plan={plan} /></Parts><Parts span={4}><TwoFactor data={data} plan={plan} /></Parts><Limits data={data} plan={plan} /></Sheet>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** Which of its rows the page has. */
const planOf = ({ fixed, companies, rules, missing }: Security) => ({ companies: companies.length + (fixed ? 1 : 0), onlyOwners: rules.signIn === "company-only", grace: rules.twoFactor !== "optional", missing: missing > 0, sharing: rules.sharing !== "off" });
type Asked = { data: Security | undefined; plan: ReturnType<typeof planOf> };

/** What its row says: who uses it, or why nobody can. */
const stateOf = ({ enabled, unreadable, settings, tried, provenAt, people }: Company) => {
  if (unreadable) return { tag: <Tag>{UNREADABLE}</Tag> };
  if (enabled) return { state: counted(people, "person", "people") };
  if (tried?.code && tried.at > (provenAt ?? 0)) return { tag: <Tag>Did not work</Tag> };
  return { state: !settings ? "Not filled in" : provenAt === null ? "Not tried yet" : "Off" };
};

function SignIn({ data, plan }: Asked) {
  const { at: { company: at, error, error_description: why }, step } = useAddress(Route);
  const show = (company: string | undefined) => step({ company, error: undefined, error_description: undefined });
  const [adds, setAdds] = useState<Provider | "choose" | null>(null);
  const [opened, setOpened] = useState<"password" | "fixed" | null>(null);
  const company = data?.companies.find(({ id }) => id === at);
  const close = () => { setAdds(null); setOpened(null); };
  const made = (id: string) => { setAdds(null); show(id); };
  // There is one Google here: choosing it again opens it.
  const google = data?.companies.find(({ isGoogle }) => isGoogle);
  const fixed = data?.fixed;
  return (
    <Block kind="lock" title="Sign-in" actions={<Button onClick={() => setAdds("choose")}>Add a company</Button>}>
      <Card>
        {fixed && <Opens mark={markOf("oidc")} name={fixed.name} under="Set on the server" state={counted(fixed.people, "person", "people")} onOpen={() => setOpened("fixed")} />}
        {!data ? <ToCome n={plan.companies} under={104} state={64} /> : data.companies.map((one) => <Opens key={one.id} mark={markOf(providerOf(one))} name={one.name} under={one.domains.join(", ") || undefined} {...stateOf(one)} onOpen={() => show(one.id)} />)}
        <Opens mark={<PixelIcon kind="key" plain />} name="Password" side={plan.onlyOwners ? "Owners only" : undefined} state={data ? counted(data.password.length, "person", "people") : <Hole w={56} />} render={data ? undefined : STILL} onOpen={() => setOpened("password")} />
      </Card>
      {adds === "choose" && <ChooseProvider onClose={close} onChoose={(provider) => (provider === "google" && google ? made(google.id) : setAdds(provider))} />}
      {data && adds === "google" && <ConnectGoogle address={data.googleAddress!} onClose={close} onSaved={() => {}} />}
      {(adds === "oidc" || adds === "saml") && <NewCompany kind={adds} onClose={close} onMade={made} />}
      {data && company && <CompanyDialog key={company.id} company={company} data={data} failed={why ?? error} onClose={() => show(undefined)} />}
      {data && opened === "password" && <Password data={data} onClose={close} />}
      {fixed && opened === "fixed" && <FixedCompany fixed={fixed} onClose={close} />}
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

function TwoFactor({ data, plan }: Asked) {
  const change = useDo(changeSignInRulesFn);
  return (
    <Block kind="device" title="Two-factor" actions={plan.missing && data && <span><Go className={css.late} to="/settings/people" search={{ only: "no-two-factor" }}>{`${count(data.missing)} missing`}</Go></span>}>
      <Card>
        <Value name="Required for">{!data ? <Choice /> : <Select label="Two-factor is required for" hideLabel options={[{ value: "optional", label: "Nobody" }, { value: "admins", label: "Admins" }, { value: "everyone", label: "Everyone" }]} value={data.rules.twoFactor} onChange={(twoFactor) => change.run({ twoFactor })} disabled={change.working} />}</Value>
        {plan.grace && <Value name="Time to set it up">{!data ? <Choice /> : <Select label="Time to set it up" hideLabel options={lengths([0, 7, 14, 30], data.rules.twoFactorGraceDays)} value={String(data.rules.twoFactorGraceDays)} onChange={(days) => change.run({ twoFactorGraceDays: Number(days) })} disabled={change.working} />}</Value>}
      </Card>
      {change.wrong && <p className={css.refused} role="alert">{change.wrong}</p>}
      {change.again}
    </Block>
  );
}

const MAY = { off: "Nothing", read: "Read", write: "Read and change" } as const;
const OPEN = { off: "Nobody", team: "The team", anyone: "Anyone" } as const;
const optionsOf = <Value extends string>(words: Record<Value, string>) => (Object.entries(words) as [Value, string][]).map(([value, label]) => ({ value, label }));

interface Limit { name: string; /** Undefined while it waits. */ n?: number; to?: string; may?: React.ReactNode; ends: React.ReactNode }

/** Everything that opens a door, and how long it does. */
function Limits({ data, plan }: Asked) {
  return <Block kind="clock" title="Limits">{data ? <Kept data={data} /> : <Rows size="choice" label="Limits" columns={LIMITS} rows={LINES.map(({ name, to, may }): Limit => ({ name, to, may: may && <Chosen w={88} />, ends: (name !== "Shared copies" || plan.sharing) && <Chosen w={56} /> }))} rowId={({ name }) => name} />}</Block>;
}
/** What opens a door, and where each is looked at. */
const LINES = [{ name: "Sessions" }, { name: "Agents", to: "/settings/agents", may: true }, { name: "Shared copies", to: "/settings/privacy", may: true }, { name: "Keys", to: "/settings/keys" }];

function Kept({ data: { rules, now, server, mayAgents } }: { data: Security }) {
  const change = useDo(changeSignInRulesFn);
  const agents = useDo(changeAgentRulesFn);
  const put = (patch: Partial<OrgPolicy>) => change.run(patch);
  const ends = (name: string, key: "sessionDays" | "shareMaxDays", days: readonly number[]) => <Choose label={`${name} end after`} options={lengths(days, rules[key])} value={String(rules[key])} onChange={(value) => put({ [key]: Number(value) })} disabled={change.working} />;
  const limits: Limit[] = [
    { name: "Sessions", n: now.sessions, ends: ends("Sessions", "sessionDays", [1, 7, 14, 30]) },
    {
      name: "Agents", n: now.agents, to: "/settings/agents",
      may: server !== null ? `${MAY[server]}, set on the server` : mayAgents ? <Choose label="Agents may" options={optionsOf(MAY)} value={rules.agents} onChange={(next) => agents.run({ agents: next })} disabled={agents.working} /> : MAY[rules.agents],
      ends: mayAgents ? <Choose label="Agents end after" options={lengths([7, 30, 90], rules.agentMaxDays)} value={String(rules.agentMaxDays)} onChange={(value) => agents.run({ agentMaxDays: Number(value) })} disabled={agents.working} /> : longFor(rules.agentMaxDays),
    },
    { name: "Shared copies", n: now.copies, to: "/settings/privacy", may: <Choose label="Who may open a shared copy" options={optionsOf(OPEN)} value={rules.sharing} onChange={(sharing) => put({ sharing })} disabled={change.working} />, ends: rules.sharing === "off" ? null : ends("Shared copies", "shareMaxDays", [7, 30, 90]) },
    { name: "Keys", n: now.keys, to: "/settings/keys", ends: <Choose label="Keys end after" options={lengths([90, 365], rules.tokenMaxDays, "Never")} value={String(rules.tokenMaxDays ?? NO_LIMIT)} onChange={(value) => put({ tokenMaxDays: value === NO_LIMIT ? null : Number(value) })} disabled={change.working} /> },
  ];
  return (
    <>
      <Rows stood size="choice" label="Limits" columns={LIMITS} rows={limits} rowId={({ name }) => name} />
      {(change.wrong || agents.wrong) && <p className={css.refused} role="alert">{change.wrong || agents.wrong}</p>}
      {change.again}{agents.again}
    </>
  );
}
/** All of them are seen at once. Without the room for it, a word and a caret. */
function Choose<Value extends string>(choice: { label: string; options: { value: Value; label: string }[]; value: Value; onChange: (value: Value) => void; disabled: boolean }) {
  return useSlim() ? <Select quiet hideLabel {...choice} /> : <Segmented {...choice} />;
}
const LIMITS: Column<Limit>[] = [
  { head: "For", width: "minmax(0, 3fr)", mid: "minmax(0, 1fr)", cell: ({ name, n, to }) => <span className={css.counted}><b>{name}</b>{to && n !== undefined ? <Go to={to}>{count(n)}</Go> : <span>{n === undefined ? <Hole w={16} /> : count(n)}</span>}</span> },
  { head: "May", width: "minmax(300px, 4fr)", mid: "160px", slim: "under", cell: ({ may }) => may },
  { head: "Ends after", width: "minmax(304px, 3fr)", mid: "100px", slim: "96px", cell: (limit) => limit.ends },
];
