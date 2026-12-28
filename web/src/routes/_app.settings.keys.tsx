import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { KeyRow } from "@server/api/keys-page.ts";
import { keysPageFn } from "../fns/settings.ts";
import { Answer, Button, Field, Hole, Nothing, CardPart, Cards, PixelIcon, Rows, Tools, usePlan, type Column } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import form from "../settings/form.module.css";
import { doesOf, hasStopped, KeyDialog, NewKey, whereOf, type Keys } from "../settings/key-dialogs.tsx";
import { date, isSoon, left, seen } from "../settings/words.ts";

const search = z.object({ /** The key that is open, or "new". */ key: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/keys")({ validateSearch: search, component: KeysPage });

type Row = KeyRow & { where: string };
function endOf(key: KeyRow) {
  if (key.revoked !== null) return `Revoked ${date(key.revoked)}`;
  if (key.expires === null) return "Never";
  if (hasStopped(key)) return `Ended ${date(key.expires)}`;
  return <span className={isSoon(key.expires) ? form.late : undefined}>{`${left(key.expires)} left`}</span>;
}
const MARK = <PixelIcon kind="key" size={18} plain />;
const COLUMNS: Column<Row>[] = [
  { head: "Key", width: "minmax(0, 1.3fr)", mid: "minmax(0, 1.2fr)", slim: "minmax(0, 1fr)", cell: ({ name }) => <span className={form.who}>{MARK}<b className={form.strong}>{name}</b></span>, waits: <span className={form.who}>{MARK}<Hole w={136} /></span> },
  { head: "Does", width: "minmax(0, 1fr)", slim: "under", cell: (key) => doesOf(key) },
  { head: "Where", width: "minmax(0, 1fr)", mid: false, cell: ({ where }) => where },
  { head: "Used", width: "116px", mid: "96px", slim: false, cell: ({ used }) => seen(used) },
  { head: "Ends", width: "116px", mid: "104px", cell: endOf },
];

/** More than these, and one is looked for by its name. */
const FEW = 10;

function KeysPage() {
  const asked = useFn(keysPageFn, undefined, { refetchInterval: false });
  const page = (data?: Keys) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

function Page({ data }: { data: Keys | undefined }) {
  const { at: { key: at }, step } = useAddress(Route);
  const plan = usePlan("keys", data && { isMany: data.keys.length > FEW, stopped: data.keys.some(hasStopped) }, { isMany: false, stopped: false });
  const [text, setText] = useState("");
  const show = (key: string | undefined) => step({ key });
  const wanted = useDeferredValue(text).trim().toLowerCase();
  const rows = data?.keys
    .map((key) => ({ ...key, where: whereOf(key, data!.projects) }))
    .filter(({ name, prefix, where }) => [name, prefix, where].some((word) => word.toLowerCase().includes(wanted)))
    .toSorted((a, b) => (b.used ?? 0) - (a.used ?? 0));
  const [working, stopped] = [rows?.filter((key) => !hasStopped(key)), rows?.filter((key) => hasStopped(key))];
  const here = data?.keys.find(({ id }) => id === at);
  const table = (label: string, some: Row[] | undefined) => <Rows label={label} columns={COLUMNS} rows={some} rowId={({ id }) => id} open={({ id }) => () => show(id)} />;
  return (
    <Cards>
      {plan.isMany && <Tools><span className={form.find}><Field label="Find a key" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></span></Tools>}
      <CardPart title="Keys" act={<Button kind="act" onClick={() => show("new")}>Add a key</Button>}>
        {!working || working.length ? table("Keys", working) : <Nothing action={wanted && <Button onClick={() => setText("")}>Show all</Button>}>{wanted ? `No key matches "${text.trim()}"` : "No key works"}</Nothing>}
      </CardPart>
      {(stopped ? stopped.length > 0 : plan.stopped) && <CardPart title="Stopped" side="last 30 days">{table("Keys that stopped", stopped)}</CardPart>}
      {data && at === "new" && <NewKey data={data} onClose={() => show(undefined)} />}
      {data && here && <KeyDialog key={here.id} row={here} data={data} onClose={() => show(undefined)} />}
    </Cards>
  );
}
