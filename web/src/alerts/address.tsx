import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { AlertRule, AlertWhen, GoodAnswer } from "@sdk";
import type { AlertPage } from "@server/api/alerts.ts";
import { tryAddressFn } from "@web/fns/alerts.ts";
import { errorText } from "@web/lib/api.ts";
import { useResting } from "@web/lib/resting.ts";
import { Block, Button, Field, IconButton, Menu, MenuItem, State } from "../kit/index.ts";
import css from "./alerts.module.css";
import { NumberField } from "./number-field.tsx";
import { hostOf } from "./rule.ts";
import { hourOf, shown } from "./words.ts";

type Address = Extract<AlertWhen, { source: "address" }>;
type Editing = { rule: AlertRule; when: Address; change: (rule: AlertRule) => void; saved?: AlertPage };

type Condition = keyof GoodAnswer;
const CONDITIONS: { id: Condition; name: string; how: string; start: GoodAnswer; choice: string }[] = [
  { id: "status", name: "Status", how: "is", start: { status: 200 }, choice: "Its status" },
  { id: "within", name: "Answers", how: "in under", start: { within: 5000 }, choice: "How fast it answers" },
  { id: "contains", name: "Page", how: "contains", start: { contains: "" }, choice: "What the page says" },
  { id: "certificate", name: "Certificate", how: "valid for", start: { certificate: 14 }, choice: "Its certificate" },
];

/** What a good answer is, each part beside what the address answers now. */
export function Good({ rule, when, change, saved }: Editing) {
  const good = when.good ?? {};
  const inCode = saved?.address?.inCode ?? false;
  const kept = saved?.address?.found ?? null;
  const isSame = saved !== undefined && JSON.stringify(saved.rule.when) === JSON.stringify(when);
  const wants = useResting(JSON.stringify({ url: when.url, good }), 600);
  // What is written is asked at once, so nobody saves an alert that fires in two minutes.
  const tried = useQuery({ queryKey: ["address", wants], queryFn: () => tryAddressFn({ data: JSON.parse(wants) as { url: string; good: GoodAnswer } }), enabled: !inCode && !(isSame && kept) && hostOf(when.url) !== "", placeholderData: keepPreviousData, retry: false, staleTime: 30_000 });
  const found = isSame && kept ? kept : inCode ? kept : (tried.data ?? null);
  const set = (next: GoodAnswer) => change({ ...rule, when: { ...when, good: next } });
  const left = CONDITIONS.filter(({ id }) => good[id] === undefined);
  const meta = tried.error && !found ? errorText(tried.error) : tried.isFetching && !found ? "asking" : found ? (found.status === null ? `${found.error}, ${hourOf(found.at)}` : `last check ${hourOf(found.at)}`) : undefined;
  return (
    <Block kind="service" title="A good answer" meta={meta} actions={!inCode && left.length > 0 && <Menu align="end" trigger={<Button>Add a condition</Button>}>{left.map(({ id, choice, start }) => <MenuItem key={id} onSelect={() => set({ ...good, ...start })}>{choice}</MenuItem>)}</Menu>}>
      <ul className={css.good}>
        {good.status === undefined && <li><b>Status</b><span>is</span><span>under 400</span>{found?.status ? <State tone={found.status < 400 ? "good" : "bad"}>{found.status}</State> : <span />}<span /></li>}
        {CONDITIONS.filter(({ id }) => good[id] !== undefined).map(({ id, name, how }) => (
          <li key={id}>
            <b>{name}</b><span>{how}</span>
            {inCode ? <span>{said(id, good)}</span> : <Value id={id} good={good} set={set} />}
            <Now id={id} good={good} found={found} />
            {inCode ? <span /> : <IconButton kind="quiet" icon="close" label={`Remove: ${name.toLowerCase()} ${how}`} onClick={() => { const { [id]: _gone, ...rest } = good; set(rest); }} />}
          </li>
        ))}
      </ul>
    </Block>
  );
}

const said = (id: Condition, good: GoodAnswer) => (id === "within" ? shown(good.within!, "ms") : id === "certificate" ? `${good.certificate} days` : String(good[id]));
function Value({ id, good, set }: { id: Condition; good: GoodAnswer; set: (good: GoodAnswer) => void }) {
  switch (id) {
    case "status":
      return <NumberField label="Status" hideLabel whole value={good.status!} onChange={(status) => status >= 100 && status < 600 && set({ ...good, status })} />;
    case "within":
      return <NumberField label="Seconds" hideLabel unit="s" value={good.within! / 1000} onChange={(seconds) => seconds <= 10 && set({ ...good, within: Math.round(seconds * 1000) })} />;
    case "contains":
      return <Field label="Text on the page" hideLabel value={good.contains} maxLength={500} autoFocus={!good.contains} onValueChange={(contains: string) => set({ ...good, contains })} />;
    case "certificate":
      return <NumberField label="Days" hideLabel whole unit="days" value={good.certificate!} onChange={(certificate) => certificate <= 365 && set({ ...good, certificate })} />;
  }
}

/** The last answer, held against this one condition. */
function Now({ id, good, found }: { id: Condition; good: GoodAnswer; found: NonNullable<AlertPage["address"]>["found"] }) {
  const state = (isGood: boolean, words: string) => <State tone={isGood ? "good" : "bad"}>{words}</State>;
  if (!found || found.status === null) return <span />;
  switch (id) {
    case "status":
      return state(found.status === good.status, String(found.status));
    case "within":
      return state(found.ms <= good.within!, shown(found.ms, "ms"));
    case "contains":
      return found.page === undefined || !good.contains ? <span /> : state(found.page, found.page ? "Found" : "Not found");
    case "certificate":
      return found.certificate === undefined ? <span /> : state(found.certificate >= good.certificate!, found.certificate < 0 ? "Ended" : `${found.certificate} days left`);
  }
}
