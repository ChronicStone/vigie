import { useState } from "react";
import * as say from "../../lib/say.ts";
import { Bar, Block, columnsOf, Ident, Ranks, type Ranked, type RankHead, Reached, type ReachedStep, Segmented, Sheet, Table, Tabs, Tag, Trail, type Columns, type TrailPart } from "../index.ts";

const LONG = "/v1/organisations/:organisationId/warehouses/:warehouseId/reservations/:reservationId/adjustments";
const HEADS: readonly RankHead[] = [{ label: "Visits", width: 84 }, { label: "One page only", width: 128, roomy: true }, { label: "Time", width: 104, roomy: true }, { label: "Met an error", width: 104 }];
const PAGES: Ranked[] = [
  { id: "a", name: <Ident>{LONG}</Ident>, share: 1, figures: ["1,204,310", "26%", "1 min 33 s", "19%"], bad: 3 },
  { id: "b", name: <Ident>/products/:slug</Ident>, share: 0.61, figures: ["734,629", "6.2%", "43 s", "0.04%"] },
  { id: "c", name: <Ident>/</Ident>, share: 0.004, figures: ["4,817", "\u2013", "\u2013", "0"] },
  { id: "rest", name: "10,412 more pages", share: 0, figures: [], isRest: true },
];
const RAIL: readonly RankHead[] = [{ label: "Visits", width: 60 }, { label: "Delivered", width: 88 }];
const FROM: Ranked[] = [
  { id: "=typed", name: "Typed or saved", share: 0.72, figures: ["91,204", "6.5%"] },
  { id: "=long", name: "a-shop-of-lamps-with-a-very-long-name.in-a-country.example", share: 0.12, figures: ["15,310", "0%"] },
  { id: "=one", name: "bing.com", share: 0.0001, figures: ["1", "100%"] },
  { id: "rest", name: "398 others", share: 0.15, figures: ["19,001", "7.1%"], isRest: true },
];
const step = (label: string, reached: number, share: number | null, drop = false): ReachedStep => ({ id: `${label} ${reached}`, label, reached, share, drop, kind: "browser", passed: Array.from({ length: 8 }, (_, i) => Math.round((reached / 8) * (0.4 + ((i * 7) % 5) / 4))) });
const BUYING = [step("Product", 1_204_310, null), step("Add to basket", 310_204, 0.26), step("Basket", 254_100, 0.82), step("Pay", 91_310, 0.36, true), step("Paid", 0, 0, true)];
const LONGEST = Array.from({ length: 9 }, (_, i) => step(i % 3 === 1 ? "Confirme l'adresse de livraison" : `Step ${i + 1}`, Math.round(9_000 / (i + 1)), i ? i / (i + 1) : null));

type Visit = { id: string; who: string; parts: TrailPart[]; more?: number; after?: { says: string; bad?: boolean } };
const S = 1000;
const few = (n: number, ms = 40 * S): TrailPart[] => Array.from({ length: n }, (_, i) => ({ took: ms * (0.4 + ((i * 7) % 5) / 3) }));
const VISITS: Visit[] = [
  { id: "one", who: "One page, a glance", parts: [{ took: 0 }] },
  { id: "paid", who: "Came to the end", parts: [...few(4), { took: 12 * S, is: "end" }], after: { says: "Paid" } },
  { id: "bad", who: "Broke at the last of 40, and went on for 312 more", parts: [...few(39), { took: 190 * S, is: "bad" }], more: 312, after: { says: "Error", bad: true } },
  { id: "all", who: "Broke on every page", parts: few(40).map((part) => ({ ...part, is: "bad" as const })), after: { says: "Error", bad: true } },
  { id: "day", who: "Left one page open for a day", parts: [{ took: 20 * S }, { took: 86_400 * S }, { took: 20 * S }] },
  { id: "here", who: "Still there", parts: [...few(2), { took: null }] },
  { id: "long", who: "An end with a long name", parts: few(30), after: { says: "Confirme l'adresse de livraison" } },
];
const visit = columnsOf<Visit>();
const COLUMNS: Columns<Visit> = [
  visit.accessor("who", { header: "Who", enableSorting: false, meta: { width: "minmax(140px, 0.8fr)" } }),
  visit.accessor("parts", { header: "What they did", enableSorting: false, cell: ({ row: { original: { parts, more, after } } }) => <Trail parts={parts} more={more} says={say.times(parts.length + (more ?? 0), "page")} after={after} />, meta: { width: "minmax(168px, 1.2fr)", waits: "bar" } }),
];
const CASES = [{ value: "there", label: "There" }, { value: "waits", label: "Waiting" }, { value: "none", label: "None" }] as const;
const TABS = [{ value: "from", label: "Came from" }, { value: "campaign", label: "Campaigns" }];

/** Ranks, a flow made small, and what someone did, with the longest of each. */
export function Visits() {
  const [shown, setShown] = useState<(typeof CASES)[number]["value"]>("there");
  const [on, setOn] = useState<string>();
  const [tab, setTab] = useState("from");
  const of = <Of,>(rows: Of[]) => (shown === "waits" ? undefined : shown === "none" ? [] : rows);
  const press = (id: string) => setOn((now) => (now === id ? undefined : id));
  return (
    <>
      <Block list title="Shown"><Bar end={<Segmented label="Shown" options={CASES} value={shown} onChange={setShown} />} /></Block>
      <Sheet>
        <Block span={8} kind="browser" title="Pages"><Ranks label="Pages of the kit" title="Page" heads={HEADS} rows={of(PAGES)} on={on} onPress={press} onMore={() => {}} /></Block>
        <Block span={4} kind="provider" title="Came from" tabs={<Tabs label="Came from" tabs={TABS} value={tab} onChange={setTab} />}><Ranks label="Came from, of the kit" heads={RAIL} rows={of(FROM)} on={on} onPress={press} under={{ name: "Bots, not counted", figure: "3,228" }} /></Block>
        <Block span={8} kind="steps" tone="bad" title="Buying" tag={<Tag>Drop at Pay</Tag>}><Reached label="Buying" steps={shown === "waits" ? undefined : shown === "none" ? BUYING.map((one) => ({ ...one, reached: 0, share: null, drop: false })) : BUYING} /></Block>
        <Block span={4} kind="steps" title="In a rail"><Reached label="In a rail" steps={shown === "waits" ? undefined : BUYING} /></Block>
        <Block span={12} kind="steps" title="Nine steps"><Reached label="Nine steps" steps={shown === "waits" ? undefined : LONGEST} waiting={9} /></Block>
        <Block span={12} kind="person" title="Visits"><Table label="Visits of the kit" columns={COLUMNS} rows={of(VISITS)} rowId={(one) => one.id} empty="No visit" fit /></Block>
      </Sheet>
    </>
  );
}
