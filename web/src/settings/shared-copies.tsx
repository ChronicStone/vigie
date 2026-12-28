import { useState } from "react";
import type { SharedRow } from "@server/api/snapshots.ts";
import { endShareFn, snapshotsFn } from "../fns/sharing.ts";
import { Answer, Block, Button, Confirm, CopyButton, Empty, EmptyToCome, Ends, Hole, MenuItem, PixelIcon, Rows, usePlan, type Column, type Kind } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "./again.tsx";
import form from "./form.module.css";
import { Facts, ReadDialog, Shown } from "./form.tsx";
import { date, left, moment } from "./words.ts";

const DRAWN: Record<SharedRow["kind"], Kind> = { trace: "traces", issue: "issue", chart: "chart", dashboard: "boards" };
const forWhom = ({ audience }: SharedRow) => (audience === "anyone" ? "Anyone with the link" : "The team");

const COLUMNS: Column<SharedRow>[] = [
  { head: "What", width: "minmax(0, 1fr)", cell: ({ kind, title }) => <span className={form.who}><PixelIcon kind={DRAWN[kind]} plain /><b className={form.strong} data-line="" title={title}><Ends as="text">{title}</Ends></b></span>, waits: <span className={form.who}><Hole w={14} as="figure" /><Hole w={136} /></span> },
  { head: "Opens for", width: "minmax(0, 0.74fr)", slim: false, cell: forWhom },
  { head: "Ends", width: "88px", align: "end", cell: ({ ends }) => <span className={form.lit}>{`${left(ends)} left`}</span> },
];
/** The frozen copies whose link still opens. */
export function SharedCopies() {
  const asked = useFn(snapshotsFn, {});
  const { n } = usePlan("shared copies", asked.data && { n: asked.data.length }, { n: 0 });
  const [opened, setOpened] = useState<string | null>(null);
  const copy = asked.data?.find(({ id }) => id === opened);
  const list = (rows: SharedRow[] | undefined) => <Rows bare size="check" waiting={n} label="Shared copies" columns={COLUMNS} rows={rows} rowId={({ id }) => id} open={({ id }) => () => setOpened(id)} />;
  return (
    <Block kind="copies" title="Shared copies">
      <Answer of={asked} waiting={n ? list(undefined) : <EmptyToCome />}>{(rows) => (rows.length ? list(rows) : <Empty>No link opens a copy</Empty>)}</Answer>
      {copy && <Copy copy={copy} onClose={() => setOpened(null)} />}
    </Block>
  );
}

function Copy({ copy, onClose }: { copy: SharedRow; onClose: () => void }) {
  const { id, title, address, mayEnd, people, by, at, ends } = copy;
  const [asking, setAsking] = useState(false);
  const end = useDo(endShareFn);
  // The link as this person's browser knows the server, like the one that "Copy link" gives.
  const here = address && new URL(new URL(address).pathname, location.origin).href;
  return (
    <>
      <ReadDialog title={title} mark={<PixelIcon kind={DRAWN[copy.kind]} size={18} plain />} more={mayEnd && <MenuItem onSelect={() => setAsking(true)}>End it</MenuItem>} onClose={onClose} actions={here ? <Button kind="primary" onClick={() => window.open(here, "_blank", "noopener")}>Open</Button> : <Button kind="primary" onClick={onClose}>Done</Button>}>
        {here && <Shown label="Link" code action={<CopyButton text={here}>Copy</CopyButton>}>{here}</Shown>}
        <Facts rows={[["Opens for", forWhom(copy)], ["Names", people === "shown" ? "Shown" : "Hidden"], ["Shared", `${moment(at)}, by ${by}`], ["Ends", `${date(ends)}, ${left(ends)} left`]]} />
      </ReadDialog>
      <Confirm open={asking} onOpenChange={(open) => { setAsking(open); end.reset(); }} title={`End the link to ${title}?`} action="End it" keep="Keep" working={end.working} onConfirm={() => end.run({ id }, onClose)}>{end.wrong || "Whoever has the link can no longer open it. It cannot be undone."}</Confirm>
      {end.again}
    </>
  );
}
