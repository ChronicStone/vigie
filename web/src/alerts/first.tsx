import { type ReactNode, useMemo, useState } from "react";
import type { Worth } from "@server/api/worth-watching.ts";
import { worthWatchingFn } from "@web/fns/alerts.ts";
import { createAlertFn } from "@web/fns/reliability.ts";
import { useAct, useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { limitSaid } from "@web/lib/limit.ts";
import * as say from "@web/lib/say.ts";
import { Amount, Block, Button, ButtonLink, type Columns, columnsOf, type GroupHead, Ident, Read, Table, Titled } from "../kit/index.ts";
import { refused } from "../shell/refused.ts";
import { Against, isPast, NowIs } from "./standing.tsx";
import { familyOf } from "./written.ts";

const [PAST, UNDER] = ["Would fire now", "Under the limit"];
const HEADS: Record<string, GroupHead> = { [PAST]: { tone: "bad" }, [UNDER]: { tone: "new" } };
const groupOf = (one: Worth) => (isPast(one) ? PAST : UNDER);

const row = columnsOf<Worth>();
const columnsFor = (end: (one: Worth) => ReactNode): Columns<Worth> => [
  row.accessor("name", { header: "Seen by Vigie", enableSorting: false, cell: ({ row: { original } }) => <Titled kind={original.kind} bad={isPast(original)} title={original.mono ? <Ident>{original.only}</Ident> : <Read>{original.only}</Read>}>{original.measure}</Titled>, meta: { width: "minmax(226px, 1fr)", phone: "minmax(0, 1fr)", waits: "pair" } }),
  row.display({ id: "now", header: "Now", cell: ({ row: { original } }) => <NowIs of={original} />, meta: { width: "104px", phone: "92px", align: "end" } }),
  row.display({ id: "against", header: "", cell: ({ row: { original } }) => <Against of={original} />, meta: { width: "minmax(66px, 0.7fr)", phone: false, waits: "bar" } }),
  row.display({ id: "limit", header: "Limit", cell: ({ row: { original } }) => <Amount>{limitSaid(original.against)}</Amount>, meta: { width: "104px", align: "end", phone: false } }),
  row.display({ id: "watch", header: "", cell: ({ row: { original } }) => <span onClick={(event) => event.stopPropagation()}>{end(original)}</span>, meta: { width: "104px", phone: "84px", align: "end" } }),
];

/** No alert yet: what Vigie sees that could have one, with the limit it would get. One press watches it, and the row itself opens it filled in, to be changed first. */
export function NothingWatched({ stay }: { /** The first one is about to be made: the page is asked to stay, for the next. Then to leave, for the list. */ stay: (stays: boolean) => void }) {
  const go = useGo();
  const asked = useFn(worthWatchingFn, undefined, { staleTime: Infinity, refetchInterval: false });
  const { mutate, isPending, variables } = useAct(createAlertFn);
  const [made, setMade] = useState<Readonly<Record<string, string>>>({});
  const columns = useMemo(() => columnsFor((one) => {
    if (made[one.id]) return <ButtonLink kind="quiet" render={<Go to={`/alerts/${made[one.id]}`} />}>Open</ButtonLink>;
    return <Button working={isPending && variables.name === one.name} onClick={() => { stay(true); mutate({ name: one.name, family: familyOf(one.rule), rule: one.rule }, { onError: refused, onSuccess: ({ id }) => setMade((all) => ({ ...all, [one.id]: id })) }); }}>Watch</Button>;
  }), [made, isPending, variables, mutate, stay]);
  const n = Object.keys(made).length;
  return (
    <Block list kind="bell" title={n ? `${say.times(n, "alert")} on` : "Nothing is watched yet"} actions={n > 0 && <Button onClick={() => stay(false)}>Show</Button>}>
      <Table of={asked} pair label="What could be watched" columns={columns} rows={asked.data} rowId={({ id }) => id} group={groupOf} heads={HEADS} onOpen={(id) => { if (made[id]) return go(`/alerts/${made[id]}`); const one = asked.data!.find((each) => each.id === id)!; go("/alerts/new", { rule: one.rule, name: one.name }); }} empty="Nothing to watch yet" />
    </Block>
  );
}
