import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { PageRow } from "@server/api/pages.ts";
import { onePageFn, pageListFn } from "@web/fns/pages.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { count, times } from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { Amount, Answer, Block, ButtonLink, type Columns, columnsOf, Empty, Field, Split, State, Table, Tabs, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarServices } from "../shell/bar.tsx";
import { useBefore } from "../shell/before.ts";
import { Go, useGo } from "../shell/go.tsx";
import { useTyped } from "../shell/typed.ts";
import { failedOf, NAMES, PageShort, saidOf, verdictOf } from "../web/page.tsx";
import css from "../web/web.module.css";

const VIEWS = ["trouble", "slow", "seen"] as const;
const search = z.object({
  by: z.enum(VIEWS).optional().catch(undefined),
  q: z.coerce.string().optional().catch(undefined),
  /** The page in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/web/pages/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: Pages });

/** Under this many views a figure is luck: it is said, and never called wrong. */
const FEWEST = 20;
const VITALS = ["paint", "press", "shift"] as const;
/** Which columns this list has: a site that measures nothing has no empty ones. */
type Plan = { isSeveral: boolean; vitals: (typeof VITALS)[number][] };
const row = columnsOf<PageRow>();
const say = (of: PageRow, is: PageRow["fault"], said: string) => (of.fault === is ? <State tone="bad">{said}</State> : of.views < FEWEST ? <span className={css.quiet}>{said}</span> : said);
const columnsFor = ({ isSeveral, vitals }: Plan): Columns<PageRow> => [
  row.accessor("page", { header: "Page", meta: { width: "minmax(220px, 1fr)" } }),
  ...(isSeveral ? [row.accessor("service", { header: "Site", meta: { width: "minmax(90px, 160px)", phone: false } })] : []),
  row.accessor("views", { header: "Views", cell: (cell) => count(cell.getValue()), meta: { width: "74px", align: "end" } }),
  row.accessor("failed", { header: "Errors", cell: ({ row: { original } }) => say(original, "errors", failedOf(original.failed)), meta: { width: "104px", align: "end", phone: false } }),
  ...vitals.map((id) => row.accessor((one) => one[id] ?? -1, { id, header: NAMES[id], cell: ({ row: { original } }) => (id === "shift" && original.shift === null && (original.press !== null || original.paint !== null) ? <span className={css.quiet}>Not measured</span> : say(original, id, saidOf(id, original[id]))), meta: { width: { paint: "118px", press: "126px", shift: "112px" }[id], align: "end", phone: false } })),
];
/** On a phone: the page and how many saw it, then what is wrong with it and the figure that says so. */
const TWO: Columns<PageRow> = [
  row.accessor("page", { header: "Page", meta: { width: "minmax(0, 1fr)" } }),
  row.accessor("views", { header: "Views", cell: (cell) => <span className={css.quiet}>{times(cell.getValue(), "view")}</span>, meta: { width: "136px", align: "end" } }),
  row.accessor((one) => one.press ?? one.paint ?? -1, { id: "said", header: "Click response", cell: ({ row: { original } }) => <span className={css.both}>{original.fault ? <State tone="bad"><span className={css.name}>{verdictOf(original)}</span></State> : <span className={css.from}>{original.press !== null ? NAMES.press : original.paint !== null ? NAMES.paint : NAMES.errors}</span>}<span className={css.last}><Amount>{original.fault === "errors" || (original.press === null && original.paint === null) ? failedOf(original.failed) : original.fault ? saidOf(original.fault, original[original.fault]) : original.press !== null ? saidOf("press", original.press) : saidOf("paint", original.paint)}</Amount></span></span>, meta: { phone: "under" } }),
];
const ORDER = { trouble: undefined, slow: { column: "press", desc: true }, seen: { column: "views", desc: true } } as const;

function Pages() {
  const { at: { by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const go = useGo();
  const narrow = useNarrow();
  /** The rail is a sheet, and nothing is chosen until it is open. */
  const isSheet = useSlim();
  const [text, setText] = useTyped(q, "at");
  const [open, setOpen] = useState(false);
  const asked = useScoped(pageListFn, {});
  const { data } = asked;
  const before = useBefore(pageListFn, {}, { part: "event", isEmpty: data?.rows.length === 0 });
  const all = before?.data.rows ?? data?.rows;
  const words = text.trim().toLowerCase();
  const rows = useMemo(() => {
    const found = data?.rows.filter(({ id }) => id.toLowerCase().includes(words));
    // No heads on a phone, so nothing else puts them in order.
    return !narrow || by === "trouble" ? found : found?.toSorted((a, b) => (by === "seen" ? b.views - a.views : (b.press ?? -1) - (a.press ?? -1)));
  }, [data, words, narrow, by]);
  const plan = usePlan<Plan>("pages", data && all && { isSeveral: data.services > 1, vitals: VITALS.filter((id) => all.some((one) => one[id] !== null)) }, { isSeveral: false, vitals: [...VITALS] });
  const said = JSON.stringify(plan);
  const columns = useMemo(() => (narrow ? TWO : columnsFor(JSON.parse(said) as Plan)), [narrow, said]);
  const sites = useMemo(() => data && [...new Set(data.rows.map(({ service }) => service))], [data]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.[0];
  const isSlow = plan.vitals.includes("press");
  const read = (id: string) => { const found = all?.find((one) => one.id === id); if (found) go("/web/pages/one", { service: found.service, page: found.page, ...before?.period }); };
  return (
    <Split label="This page" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here || (!rows && !asked.error) ? <Rail row={here} /> : null}>
      <BarServices of={sites} />
      <Block
        list
        title="Pages"
        tabs={<Tabs label="Which pages" value={by} onChange={(next) => step({ by: next === "trouble" ? undefined : next, at: undefined })} tabs={[{ value: "trouble", label: "Trouble" }, ...(isSlow || by === "slow" ? [{ value: "slow" as const, label: "Slowest" }] : []), { value: "seen", label: "Most seen" }]} />}
        actions={<Field label="Find a page" hideLabel icon="search" type="search" placeholder="Find a page" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />}
      >
        <Table
          of={asked}
          key={by}
          label="Pages"
          columns={columns}
          rows={rows}
          before={before && { rows: before.data.rows, says: before.says, onOpen: read }}
          rowId={(one) => one.id}
          bare={narrow}
          selected={isSheet && !open ? undefined : here?.id}
          onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onOpen={read}
          isBad={(one) => one.fault !== null}
          defaultSort={narrow ? undefined : ORDER[by]}
          empty={text ? <Unmatched text={text} onClear={() => setText("")} /> : <Empty kind="browser" action={!before && <ButtonLink render={<Go to="/services/connect" />}>Connect a site</ButtonLink>}>No page seen in this period</Empty>}
        />
      </Block>
    </Split>
  );
}

function Rail({ row: one }: { row: PageRow | undefined }) {
  const asked = useScoped(onePageFn, { service: one?.service ?? "", page: one?.page ?? "" }, { enabled: one !== undefined });
  return <Answer key={one?.id} of={asked} waiting={<PageShort row={one} page={undefined} />}>{(page) => <PageShort row={one} page={page} />}</Answer>;
}
