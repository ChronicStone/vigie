import { createFileRoute, redirect } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo } from "react";
import { z } from "@web/lib/search.ts";
import type { issueList, IssueView } from "@server/api/issues.ts";
import { issueListFn } from "@web/fns/issues.ts";
import { homeNeedsFn } from "@web/fns/home.ts";
import { useFn } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { useScope } from "@web/lib/scope.ts";
import { useAddress } from "@web/lib/address.ts";
import { midnight } from "@web/lib/attempts.ts";
import { useOpen } from "@web/lib/go.tsx";
import { ago, count } from "@web/lib/say.ts";
import css from "../issues/issues.module.css";
import { Many } from "../issues/many.tsx";
import { COLUMNS, Held, MayChange, type Row, SMALL, withTwins } from "../issues/rows.tsx";
import { Strip, Top } from "../issues/top.tsx";
import { Nothing } from "../shell/nothing.tsx";
import { Block, Field, type GroupHead, Note, Table, Tabs, Unmatched, usePicks, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { readKept, writeKept } from "../shell/keep.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { useTyped } from "../shell/typed.ts";

/** `inbox`: the open ones by what they ask for. `open`: the same by day. */
const VIEWS = ["inbox", "mine", "open", "expected", "fixed"] as const satisfies readonly ("inbox" | IssueView)[];
type View = (typeof VIEWS)[number];
const viewIn = z.enum(VIEWS).optional().catch(undefined);
const search = z.object({
  view: viewIn,
  q: z.string().optional().catch(undefined),
  /** The issue that was read beside the list, and the filter of V1: both are still in links people kept. */
  at: z.string().optional().catch(undefined),
  f: z.string().optional().catch(undefined),
});
const FROM_V1: Record<string, View> = { resolved: "fixed", archived: "expected", muted: "expected" };
export const Route = createFileRoute("/_app/issues/")({
  validateSearch: search,
  beforeLoad: ({ search: { at, f, view, q, ...scope } }) => {
    if (at) throw redirect({ to: "/issues/$fp", params: { fp: at }, search: scope, replace: true });
    if (f) throw redirect({ to: "/issues", search: { ...scope, q, view: view ?? FROM_V1[f] }, replace: true });
  },
  staticData: { tools: ["services", "live"] },
  component: IssuesPage,
});

const GROUPS = { active: "Active", new: "New", quiet: "Quiet" } as const;
const HEADS = { [GROUPS.new]: { tone: "new" }, [GROUPS.active]: { tone: "bad" }, [GROUPS.quiet]: { tone: "quiet" } } as const satisfies Record<string, GroupHead>;
/** The rows can be the first of many: their heads say how many there are. */
const headsOf = (groups: Open["groups"]): Record<string, GroupHead> => Object.fromEntries(Object.entries(GROUPS).map(([group, name]) => [name, { ...HEADS[name], count: groups[group as keyof typeof GROUPS] }]));
const groupOf = ({ group }: Row) => (group ? GROUPS[group] : "");
const dayOf = ({ last }: Row) => { const said = ago(last); return / ago$|^now$/.test(said) ? "Last 24 hours" : said; };

type Open = Awaited<ReturnType<typeof issueList>>["open"];
/** What stands beside the list looks at a month: an issue of last week is no less open today. */
const monthTo = (now: number) => ({ from: midnight(now) - 29 * 86_400_000, to: now });
/** What is stuck is stuck now. */
const LATELY = 6 * 3_600_000;

/** What is kept of this list under a name. */
const KEPT = ["q", "view"] as const;
const LABELS = { inbox: "Inbox", open: "Open", mine: "Mine", expected: "Expected", fixed: "Fixed" } as const satisfies Record<View, string>;
const NONE = { inbox: "Nothing to triage", open: "No open issue", mine: "No issue is yours", expected: "Nothing is called expected", fixed: "Nothing fixed yet" } as const satisfies Record<View, string>;
const isOpen = ({ group }: Row) => group !== null;
const nameOf = ({ fp }: Row) => fp;
const titleOf = ({ title }: Row) => title;

function IssuesPage() {
  const { at: { view = "inbox", q = "" }, step } = useAddress(Route);
  const [openPage, narrow] = [useOpen(), useNarrow()];
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text);
  const now = useNow();
  const { params } = useScope();
  const asked = useFn(issueListFn, { ...params, ...monthTo(now), view: view === "inbox" ? "open" : view, ...(wanted && { q: wanted }) });
  const needs = useFn(homeNeedsFn, { ...params, from: now - LATELY, to: now }).data?.needs;
  const held = useMemo(() => new Map(needs?.flatMap(({ about, title, value }) => (about === "queue" && value ? [[title, value] as const] : []))), [needs]);
  const { data } = asked;
  const rows = useMemo(() => data && withTwins(view === "open" ? data.rows.toSorted((a, b) => b.last - a.last) : data.rows), [data, view]);
  // While nobody gave one a priority, there is no column for it.
  const ranked = usePlan("issues ranked", rows?.some(({ priority }) => priority), false);
  const columns = useMemo(() => (narrow ? SMALL : COLUMNS.filter(({ id }) => id !== "priority" || ranked)), [narrow, ranked]);
  // The boxes keep their room while the list waits.
  const mayChange = usePlan("issues may change", data?.mayChange, true);
  const picks = usePicks({ rows, rowId: nameOf, able: mayChange && (view === "inbox" || view === "open" || view === "mine") ? isOpen : null, named: titleOf });
  const all = data?.counts[view === "inbox" ? "open" : view] ?? 0;
  const { clear } = picks;
  // Another list: what was picked in the last one is not in it.
  useEffect(clear, [clear, wanted, view]);
  const picked = picks.picked.size > 0 && rows?.filter(picks.has);
  return (
    <>
      {!narrow && <Top of={data?.open} needs={needs} />}
      <Block
        list
        title="Issues"
        tabs={picked ? <span className={css.picked} role="status">{`${count(picked.length)} picked`}</span> : (
          <>
            <Tabs label="Which issues" waiting={!data} value={view} onChange={(next) => step({ view: next === "inbox" ? undefined : next })} tabs={VIEWS.map((value) => ({ value, label: LABELS[value], count: value === "inbox" ? data && data.open.groups.active + data.open.groups.new : data?.counts[value] }))} />
            <span className={css.find}><Field label="Find an issue" hideLabel icon="search" type="search" placeholder="Find an issue" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></span>
          </>
        )}
        actions={picked ? <Many of={picked} onClear={clear} /> : (
          <KeptSearches scope="issues" kind="issue" now={writeKept({ q, view: view === "inbox" ? undefined : view })} read={(filter) => writeKept(readKept(filter, KEPT))} onPick={(saved) => { const kept = readKept(saved, KEPT); step({ q: kept.q, view: viewIn.parse(kept.view) }); }} />
        )}
      >
        {narrow && <Strip of={data?.open} needs={needs} />}
        <MayChange value={mayChange}><Held value={held}><Table
          key={view}
          of={asked}
          label="Issues"
          pair={narrow ? "drawn" : true}
          columns={columns}
          rows={rows}
          rowId={nameOf}
          picks={picks}
          onOpen={(id) => openPage({ is: "issue", id })}
          group={view === "inbox" || view === "mine" ? groupOf : view === "open" ? dayOf : undefined}
          heads={data && view === "inbox" && !wanted ? headsOf(data.open.groups) : HEADS}
          empty={wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : <Nothing one="issue" part="event" kind="issue" calm={NONE[view]} />}
        /></Held></MayChange>
        {data && all > data.rows.length && <Note>{`The first ${count(data.rows.length)} of ${count(all)}`}</Note>}
      </Block>
    </>
  );
}
