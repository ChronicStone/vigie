import type { OneVisit, VisitDid, VisitLine } from "@server/api/web-types.ts";
import { oneVisitFn } from "@web/fns/web.ts";
import { useScoped } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import { at, clock, times } from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, columnsOf, type Columns, Compared, Hole, IconButton, Ident, Note, Pairs, Read, Table, Tag, TwoLines, usePlan } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import css from "./web.module.css";
import { factRead, factSaid, stay } from "./words.tsx";

/** What the list knows of the chosen one is there at once, and only the rest waits. */
export const useVisit = (of: VisitLine | undefined, flow: string | undefined) => useScoped(oneVisitFn, { id: of?.id ?? "", flow }, { enabled: of !== undefined });
type Asked = ReturnType<typeof useVisit>;

/** A page they saw and what they did there, or what broke on it. */
interface Seen { id: string; page: string; says: string; ms: number | null; share: number; at: number; isBad: boolean; isHere: boolean; to: Subject }
const calledOf = ({ call }: VisitDid) => (call ? `${call.method} ${call.route}${call.status ? `, ${call.status}` : ""}` : "");
const isBroken = ({ kind, call }: VisitDid) => kind === "failed" || Boolean(call?.failed);
function seenOf({ pages, began }: OneVisit): Seen[] {
  const longest = Math.max(1, ...pages.map(({ ms }) => ms ?? 0));
  return pages.flatMap(({ page, service, ms, trace, did, at: came }, i) => [
    { id: String(i), page, says: did.filter((one) => !isBroken(one)).map((one) => one.says || calledOf(one)).filter(Boolean).join(", "), ms, share: (ms ?? 0) / longest, at: began + came, isBad: false, isHere: ms === null, to: trace ? { is: "trace", id: trace } : { is: "page", service, page } },
    ...did.filter(isBroken).map((one, nth): Seen => ({ id: `${i} ${nth}`, page, says: [one.says, calledOf(one)].filter(Boolean).join(", "), ms: null, share: 0, at: began + one.at, isBad: true, isHere: false, to: one.issue ? { is: "issue", id: one.issue } : one.trace ? { is: "trace", id: one.trace } : { is: "page", service, page } })),
  ]);
}

const row = columnsOf<Seen>();
const COLUMNS: Columns<Seen> = [
  row.accessor("page", { header: "Page", enableSorting: false, cell: ({ row: { original: { page, says, isBad } } }) => (says ? <TwoLines name={<Ident>{page}</Ident>} under={<span className={css.name} title={says}><Read as="error">{says}</Read></span>} bad={isBad} /> : <Ident>{page}</Ident>), meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor("ms", { header: "Time", enableSorting: false, cell: ({ row: { original: { ms, share, at: time, isBad, isHere } } }) => (isBad ? clock(time, "second") : isHere ? <span className={css.here}>Here now</span> : <span className={css.took}><Compared share={share}>{stay(ms!)}</Compared></span>), meta: { width: "272px", without: "116px", phone: "96px", align: "end", waits: "compared" } }),
];

/** Every page of the visit that is chosen, one under the other. `onClose`: it has the place of the list. */
export function VisitRead({ of, asked, end, onClose }: { /** Undefined while the list itself waits. */ of?: VisitLine; asked: Asked; end: string | null; onClose?: () => void }) {
  const open = useOpen();
  const page = (its?: OneVisit) => {
    const { who = null, here = false, done = false, error = false, began } = its ?? of ?? {};
    const rows = its && seenOf(its);
    const tag = its?.failedAt ? <Tag>{`Failed at ${its.failedAt}`}</Tag> : error ? <Tag>Met an error</Tag> : here ? <Tag tone="good">Here now</Tag> : done && end ? <Tag tone="quiet">{end}</Tag> : undefined;
    return (
      <Block list kind="person" title={began ? (who?.name ?? "Someone") : <Hole w={96} />} meta={began && at(began)} link={who ? <Go {...toOf({ is: "person", id: who.id })} /> : undefined} actions={<>{tag}{onClose && <IconButton icon="close" label="Back to the visits" onClick={onClose} />}</>}>
        <Table label="Pages of this visit" bare pair of={asked} columns={COLUMNS} rows={rows} rowId={({ id }) => id} isBad={({ isBad }) => isBad} onOpen={(id) => { const one = rows?.find((each) => each.id === id); if (one) open(one.to); }} empty="No page left yet" />
        {(its?.more ?? 0) > 0 && <Note>{times(its!.more, "more page")}</Note>}
      </Block>
    );
  };
  return <Answer key={of?.id} of={asked} waiting={page()}>{page}</Answer>;
}

/** The error they met, or else where they came from and with what: what is known, and nothing of what is not. */
export function VisitAbout({ of, asked }: { of?: VisitLine; asked: Asked }) {
  const its = asked.data;
  // Which of the two it was the last time, until one is chosen.
  const { isBad } = usePlan("visit about", of && { isBad: its?.error ?? of.error }, { isBad: false });
  const fault = its && seenOf(its).find((one) => one.isBad);
  const facts = its && [
    ["From", factRead("from", its.from ?? "")] as const,
    its.campaign !== "" && its.campaign !== its.from && ["Campaign", its.campaign] as const,
    its.browser !== "" && ["Browser", its.browser] as const,
    (its.device || its.system) !== "" && ["System", [its.system, its.device && factSaid("device", its.device)].filter(Boolean).join(", ")] as const,
    fault !== undefined && ["At", clock(fault.at, "second")] as const,
    its.release !== "" && ["Release", factRead("release", its.release)] as const,
  ].filter((fact) => fact !== false);
  // Who came by a campaign has a line more.
  const plan = usePlan(isBad ? "visit facts, met an error" : "visit facts", facts && { names: facts.map(([name]) => name), lines: fault ? Math.ceil(fault.says.length / 72) : 0 }, isBad ? { names: ["From", "Browser", "System", "At", "Release"], lines: 1 } : { names: ["From", "Browser", "System", "Release"], lines: 0 });
  if (asked.error) return null;
  return (
    <Block kind={isBad ? "issue" : "provider"} tone={isBad ? "bad" : undefined} title={isBad ? "Met an error" : "Came from"} actions={isBad && (its ? its.issue && <ButtonLink render={<Go {...toOf({ is: "issue", id: its.issue })} />}>Open issue</ButtonLink> : <Hole w={96} as="control" />)}>
      {fault && <div className={css.fault}><b><Read as="error">{fault.says}</Read></b><Ident>{fault.page}</Ident></div>}
      {!its && plan.lines > 0 && <div className={css.fault} aria-hidden="true"><b>{Array.from({ length: plan.lines }, (_, i) => <div key={i}><Hole w={i ? "40%" : "80%"} /></div>)}</b><span><Hole w={96} /></span></div>}
      {facts ? <Pairs rows={facts} /> : <Pairs waiting={plan.names} />}
    </Block>
  );
}
