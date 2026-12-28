import { createFileRoute, redirect } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo } from "react";
import { z } from "@web/lib/search.ts";
import type { issueList, IssueView } from "@server/api/issues.ts";
import { issueListFn } from "@web/fns/issues.ts";
import { useScoped } from "@web/lib/api.ts";
import { useAddress } from "@web/lib/address.ts";
import { useOpen } from "@web/lib/go.tsx";
import { count } from "@web/lib/say.ts";
import css from "../issues/issues.module.css";
import { Many } from "../issues/many.tsx";
import { COLUMNS, MayChange, type Row, SMALL, withTwins } from "../issues/rows.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { Block, Field, type Figure, Figures, type GroupHead, Note, Table, Tabs, toCome, Unmatched, usePicks, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { readKept, writeKept } from "../shell/keep.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { useTyped } from "../shell/typed.ts";

const VIEWS = ["open", "mine", "expected", "fixed"] as const satisfies readonly IssueView[];
const viewIn = z.enum(VIEWS).optional().catch(undefined);
const search = z.object({
  view: viewIn,
  q: z.string().optional().catch(undefined),
  /** The issue that was read beside the list, and the filter of V1: both are still in links people kept. */
  at: z.string().optional().catch(undefined),
  f: z.string().optional().catch(undefined),
});
const FROM_V1: Record<string, IssueView> = { resolved: "fixed", archived: "expected", muted: "expected" };
export const Route = createFileRoute("/_app/issues/")({
  validateSearch: search,
  beforeLoad: ({ search: { at, f, view, q, ...scope } }) => {
    if (at) throw redirect({ to: "/issues/$fp", params: { fp: at }, search: scope, replace: true });
    if (f) throw redirect({ to: "/issues", search: { ...scope, q, view: view ?? FROM_V1[f] }, replace: true });
  },
  staticData: { tools: ["services", "period", "live"] },
  component: IssuesPage,
});

const GROUPS = { new: "New", active: "Active", quiet: "Quiet" } as const;
const HEADS = { [GROUPS.new]: { tone: "new" }, [GROUPS.active]: { tone: "bad" }, [GROUPS.quiet]: { tone: "quiet" } } as const satisfies Record<string, GroupHead>;
/** The rows can be the first of many: their heads say how many there are. */
const headsOf = (groups: Open["groups"]): Record<string, GroupHead> => Object.fromEntries(Object.entries(GROUPS).map(([group, name]) => [name, { ...HEADS[name], count: groups[group as keyof typeof GROUPS] }]));
const groupOf = ({ group }: Row) => (group ? GROUPS[group] : "");

type Open = Awaited<ReturnType<typeof issueList>>["open"];
/** `3 active, 1 new`: only those there are. */
const said = (parts: Record<string, number>) => Object.entries(parts).flatMap(([what, n]) => (n > 0 ? [`${count(n)} ${what}`] : [])).join(", ");
const figuresOf = ({ groups: { active, new: fresh }, customers, fixes, errors }: Open): Figure[] => [
  { id: "needs", label: "Needs someone", value: count(active + fresh), note: said({ new: fresh, active }) },
  { id: "customers", label: "Customers hit", value: count(customers) },
  ...(fixes.ready + fixes.running > 0 ? [{ id: "fixes", label: "Fixes", value: count(fixes.ready + fixes.running), note: said(fixes) }] : []),
  { id: "errors", label: "Errors", value: count(errors.reduce((sum, n) => sum + n, 0)) },
];
const FIGURES = toCome(figuresOf({ groups: { new: 0, active: 1, quiet: 0 }, customers: 0, fixes: { ready: 0, running: 0 }, errors: [] }));

/** What is kept of this list under a name. */
const KEPT = ["q", "view"] as const;
const LABELS = { open: "Open", mine: "Mine", expected: "Expected", fixed: "Fixed" } as const satisfies Record<IssueView, string>;
const NONE = { open: "No open issue", mine: "No issue is yours", expected: "Nothing is called expected", fixed: "Nothing fixed yet" } as const satisfies Record<IssueView, string>;
const isOpen = ({ group }: Row) => group !== null;
const nameOf = ({ fp }: Row) => fp;
const titleOf = ({ title }: Row) => title;

function IssuesPage() {
  const { at: { view = "open", q = "" }, step } = useAddress(Route);
  const [openPage, narrow] = [useOpen(), useNarrow()];
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text);
  const asked = useScoped(issueListFn, { view, ...(wanted && { q: wanted }) });
  const { data } = asked;
  const rows = useMemo(() => data && withTwins(data.rows), [data]);
  const figures = data && figuresOf(data.open);
  const coming = usePlan("issues figures", figures && toCome(figures), FIGURES);
  // While nobody gave one a priority, there is no column for it.
  const ranked = usePlan("issues ranked", rows?.some(({ priority }) => priority), false);
  const columns = useMemo(() => (narrow ? SMALL : COLUMNS.filter(({ id }) => id !== "priority" || ranked)), [narrow, ranked]);
  // The boxes keep their room while the list waits.
  const mayChange = usePlan("issues may change", data?.mayChange, true);
  const picks = usePicks({ rows, rowId: nameOf, able: mayChange && (view === "open" || view === "mine") ? isOpen : null, named: titleOf });
  const { clear } = picks;
  // Another list: what was picked in the last one is not in it.
  useEffect(clear, [clear, wanted, view]);
  const picked = picks.picked.size > 0 && rows?.filter(picks.has);
  return (
    <>
      <Figures label="Open issues" {...(figures ? { figures } : { waiting: true, figures: coming })} />
      <Block
        list
        title="Issues"
        tabs={picked ? <span className={css.picked} role="status">{`${count(picked.length)} picked`}</span> : <Tabs label="Which issues" waiting={!data} value={view} onChange={(next) => step({ view: next === "open" ? undefined : next })} tabs={VIEWS.map((value) => ({ value, label: LABELS[value], count: data?.counts[value] }))} />}
        actions={picked ? <Many of={picked} onClear={clear} /> : (
          <>
            <Field label="Find an issue" hideLabel icon="search" type="search" placeholder="Find an issue" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
            <KeptSearches scope="issues" kind="issue" now={writeKept({ q, view: view === "open" ? undefined : view })} read={(filter) => writeKept(readKept(filter, KEPT))} onPick={(saved) => { const kept = readKept(saved, KEPT); step({ q: kept.q, view: viewIn.parse(kept.view) }); }} />
          </>
        )}
      >
        <MayChange value={mayChange}><Table
          key={view}
          of={asked}
          label="Issues"
          pair
          columns={columns}
          rows={rows}
          rowId={nameOf}
          picks={picks}
          onOpen={(id) => openPage({ is: "issue", id })}
          group={view === "open" || view === "mine" ? groupOf : undefined}
          heads={data && view === "open" && !wanted ? headsOf(data.open.groups) : HEADS}
          empty={wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : <Nothing one="issue" part="event" kind="issue" calm={NONE[view]} />}
        /></MayChange>
        {data && data.counts[view] > data.rows.length && <Note>{`The first ${count(data.rows.length)} of ${count(data.counts[view])}`}</Note>}
      </Block>
    </>
  );
}
