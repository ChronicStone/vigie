import type { CustomerList, CustomerRow } from "@server/api/customers.ts";
import * as say from "@web/lib/say.ts";
import { type Columns, columnsOf, Named, State } from "../kit/index.ts";
import css from "./customers.module.css";
import { Presence, PresenceHours } from "./day.tsx";
import { agoOf, troubleOf, worthOf } from "./words.ts";

/** What the wait keeps of the list: what they are worth is said in the words of the app, and there are groups only when somebody is in trouble. */
export type Plan = { worth: { label: string; currency: string } | null; trouble: boolean; /** They are on more than one plan. */ tiers: boolean; more: boolean };
export const FIRST: Plan = { worth: null, trouble: true, tiers: true, more: false };
export const planOf = ({ worth, rows, plans }: CustomerList, more: boolean): Plan => ({ worth, trouble: rows.some(({ trouble }) => trouble), tiers: plans.length > 1, more });

const row = columnsOf<CustomerRow>();
const worthIn = ({ worth, requests }: CustomerRow, plan: Plan) => (!plan.worth ? say.times(requests, "request") : worth === null ? "" : worthOf(worth, plan.worth.currency));
const seenOf = ({ isHere, seen }: CustomerRow) => (isHere ? "Now" : agoOf(seen));
/** On a phone what is wrong is a line under their name. Whoever is fine has what they are worth there. */
export function columnsFor(plan: Plan, period: readonly [from: number, to: number], narrow: boolean): Columns<CustomerRow> {
  const seen = row.accessor("seen", { header: "Seen", cell: ({ row: { original } }) => seenOf(original), meta: { width: "108px", align: "end", phone: "104px" } });
  if (narrow) return [
    row.accessor("name", { header: "Customer", enableSorting: false, cell: ({ row: { original: { name, trouble } } }) => (trouble ? <State tone="bad">{name}</State> : name), meta: { width: "1fr", phone: "minmax(0, 1fr)", waits: "name" } }),
    row.accessor((one) => (one.trouble ? troubleOf(one.trouble, period[1]) : [worthIn(one, plan), one.plan].filter(Boolean).join(", ")), { id: "line", header: "Trouble", enableSorting: false, meta: { width: "1fr", phone: "under", waits: "name" } }),
    seen,
  ];
  return [
    row.accessor("name", { header: "Customer", enableSorting: false, meta: { width: "minmax(192px, 2fr)", waits: "name" } }),
    ...(plan.trouble ? [row.accessor((one) => one.trouble?.says ?? "", { id: "trouble", header: "Trouble", enableSorting: false, cell: ({ row: { original: { trouble } } }) => trouble && <span className={css.pair}><Named kind={trouble.kind} bad>{trouble.says}</Named><span>{trouble.waits ? say.since(trouble.at, period[1]) : trouble.times > 1 ? `×${say.count(trouble.times)}` : ""}</span></span>, meta: { width: "minmax(268px, 3fr)", waits: "name" } })] : []),
    row.accessor("visits", { id: "day", header: () => <PresenceHours period={period} />, enableSorting: false, cell: ({ row: { original: one } }) => <Presence visits={one.visits} marks={one.marks} period={period} />, meta: { width: "minmax(92px, 2fr)", phone: false, waits: "bar" } }),
    row.accessor((one) => (plan.worth ? (one.worth ?? -1) : one.requests), { id: "worth", header: plan.worth?.label ?? "Requests", cell: ({ row: { original: one } }) => (plan.worth ? worthIn(one, plan) : say.count(one.requests)), meta: { width: "100px", align: "end", phone: false } }),
    seen,
  ];
}
