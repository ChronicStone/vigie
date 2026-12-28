import { useState } from "react";
import type { SharedRow } from "@server/api/snapshots.ts";
import { endShareFn, snapshotsFn } from "../fns/sharing.ts";
import { Answer, Block, Button, Confirm, CopyButton, MenuItem, PixelIcon, Sheet, Things, usePlan, type Kind } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "./again.tsx";
import { Facts, ReadDialog, Shown } from "./form.tsx";
import { date, left, moment } from "./words.ts";

const DRAWN: Record<SharedRow["kind"], Kind> = { trace: "traces", issue: "issue", chart: "chart", dashboard: "boards" };
const OF: Record<SharedRow["kind"], string> = { trace: "Trace", issue: "Issue", chart: "Chart", dashboard: "Dashboard" };
const forWhom = ({ audience }: SharedRow) => (audience === "anyone" ? "Anyone with the link" : "The team");

/** The frozen copies whose link still opens. With none there is nothing to end. */
export function SharedCopies() {
  const asked = useFn(snapshotsFn, {});
  const { isAny } = usePlan("shared copies", asked.data && { isAny: asked.data.length > 0 }, { isAny: false });
  const [opened, setOpened] = useState<string | null>(null);
  const copy = asked.data?.find(({ id }) => id === opened);
  const list = (rows?: SharedRow[]) => <Things label="Shared copies" rows={rows} rowId={({ id }) => id} icon="traces" lanes={[470, 220, 260, 120]} thing={(row) => ({ icon: DRAWN[row.kind], name: row.title, under: OF[row.kind], lanes: [["Opens for", <b key="for">{forWhom(row)}</b>], ["Shared by", `By ${row.by}`], ["Ends", `${left(row.ends)} left`]], phone: { under: forWhom(row), end: `${left(row.ends)} left` }, open: () => setOpened(row.id) })} />;
  if (!isAny && !asked.error) return asked.isPending && <span data-wait="" hidden />;
  return (
    <Sheet><Block kind="copies" title="Shared copies" meta={asked.data?.length}>
      <Answer of={asked} waiting={list()}>{list}</Answer>
      {copy && <Copy copy={copy} onClose={() => setOpened(null)} />}
    </Block></Sheet>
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
