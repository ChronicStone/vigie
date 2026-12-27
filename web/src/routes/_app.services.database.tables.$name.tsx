import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { tablePageFn } from "@web/fns/tables.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { typed } from "@web/lib/words.ts";
import { Answer, Tabs, usePlan } from "../kit/index.ts";
import { RowsOf } from "../services/rows.tsx";
import { TableSql } from "../services/table-sql.tsx";
import { TableOverview } from "../services/table.tsx";
import { BarTabs, PageName } from "../shell/bar.tsx";

const filter = z.object({ column: z.string(), op: z.string(), value: z.string().optional() });
const search = z.object({ view: z.enum(["rows", "sql"]).optional().catch(undefined), q: typed, where: z.array(filter).optional().catch(undefined), sort: z.string().optional().catch(undefined), asc: z.literal(true).optional().catch(undefined), row: typed });
export const Route = createFileRoute("/_app/services/database/tables/$name")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: OneTable });

function OneTable() {
  const { name } = Route.useParams();
  const { at: { view, q, where, sort, asc, row }, step, set } = useAddress(Route);
  const asked = useScoped(tablePageFn, { table: name });
  const page = asked.data?.name === name ? asked.data : undefined;
  const may = usePlan("table opens", page?.may, { rows: true, sql: false });
  const tabs = [{ value: "overview", label: "Overview" }, ...(may.rows ? [{ value: "rows", label: "Rows" }] : []), ...(may.sql ? [{ value: "sql", label: "SQL" }] : [])];
  const shown = tabs.some(({ value }) => value === view) ? view! : "overview";
  return (
    <>
      <PageName>{name}</PageName>
      {tabs.length > 1 && <BarTabs><Tabs label="This table" tabs={tabs} value={shown} onChange={(next) => step({ view: next === "overview" ? undefined : (next as "rows" | "sql"), q: undefined, where: undefined, sort: undefined, asc: undefined, row: undefined })} /></BarTabs>}
      {/* What asks by itself is there at once: its rows, or a place to write. */}
      {asked.error && !page ? <Answer of={asked}>{() => null}</Answer>
        : shown === "rows" ? <RowsOf key={name} table={name} about={page?.about ?? undefined} search={{ q, where, sort, asc, row }} step={step} set={set} />
        : shown === "sql" ? <TableSql key={name} table={name} />
        : <Answer of={asked} waiting={<TableOverview name={name} />}>{(page) => <TableOverview key={name} name={name} page={page} />}</Answer>}
    </>
  );
}
