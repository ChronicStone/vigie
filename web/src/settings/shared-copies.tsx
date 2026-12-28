import { useState } from "react";
import type { SharedRow } from "@server/api/snapshots.ts";
import { endShareFn, snapshotsFn } from "../fns/sharing.ts";
import { Answer, Button, Card, Confirm, CopyButton, Ends, Hole, MenuItem, Nothing, Opens, CardPart, PixelIcon, usePlan, type Kind } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "./again.tsx";
import { Facts, ReadDialog, Shown } from "./form.tsx";
import { CardToCome } from "./to-come.tsx";
import { date, left, moment } from "./words.ts";

const DRAWN: Record<SharedRow["kind"], Kind> = { trace: "traces", issue: "issue", chart: "chart", dashboard: "boards" };
const forWhom = ({ audience }: SharedRow) => (audience === "anyone" ? "Anyone with the link" : "The team");

/** The frozen copies whose link still opens. */
export function SharedCopies() {
  const asked = useFn(snapshotsFn, {});
  const { n } = usePlan("shared copies", asked.data && { n: asked.data.length }, { n: 0 });
  const [opened, setOpened] = useState<string | null>(null);
  const copy = asked.data?.find(({ id }) => id === opened);
  return (
    <CardPart title="Shared copies" count={n ? (asked.data ? n : <Hole w={8} />) : undefined}>
      <Answer of={asked} waiting={<CardToCome n={n} side={120} state={72} />}>
        {(rows) => (rows.length ? <Card>{rows.map((row) => <Opens key={row.id} mark={<PixelIcon kind={DRAWN[row.kind]} size={18} plain />} name={<span data-line="" title={row.title}><Ends as="text">{row.title}</Ends></span>} side={forWhom(row)} state={`${left(row.ends)} left`} onOpen={() => setOpened(row.id)} />)}</Card> : <Nothing>No link opens a copy</Nothing>)}
      </Answer>
      {copy && <Copy copy={copy} onClose={() => setOpened(null)} />}
    </CardPart>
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
