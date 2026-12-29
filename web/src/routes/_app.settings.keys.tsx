import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { KeyRow } from "@server/api/keys-page.ts";
import { keysPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, Field, type Kind, LifeCells, NothingYet, Sheet, type ThingProps, Things, usePlan } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { doesOf, hasStopped, KeyDialog, NewKey, whereOf, type Keys } from "../settings/key-dialogs.tsx";
import { date, isSoon, left, seen } from "../settings/words.ts";
import { BarNew, BarTools } from "../shell/bar.tsx";

const search = z.object({ /** The key that is open, or "new". */ key: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/keys")({ validateSearch: search, component: KeysPage });

/** More than these, and one is looked for by its name. */
const FEW = 10;
const LANES = [380, 180, 140, 190, 142];
/** What it does, by its shape. */
const iconOf = ({ kind }: KeyRow, does: string): Kind => (kind === "ingest" ? "service" : kind === "browser" ? "browser" : kind === "deploy" ? "release" : does.startsWith("Applies") ? "file" : "chart");
/** "Sent telemetry", for one that does it no more. */
const didOf = (does: string) => does.replace("Sends", "Sent").replace("Declares", "Declared").replace("Applies", "Applied").replace("Reads", "Read").replace("changes", "changed");

function working(key: KeyRow, now: number): Pick<ThingProps, "lanes" | "phone"> {
  const { used, at, expires } = key;
  const last = seen(used);
  const lit = last === "Now" ? <b>{last}</b> : last;
  if (expires === null) return { lanes: [["Last used", lit], ["Life", null], ["Ends", "Never ends"]], phone: { end: last } };
  const [soon, spent, says] = [isSoon(expires, now), (now - at) / (expires - at), `${left(expires, now)} left`];
  const tone = soon ? "soon" : undefined;
  const ends = <span data-soon={soon || undefined}>{says}</span>;
  return { lanes: [["Last used", lit], ["Life", <LifeCells key="life" spent={spent} tone={tone} />], ["Ends", ends]], phone: { end: <>{ends}<LifeCells spent={spent} tone={tone} of={12} /></> } };
}
function stopped({ revoked, expires }: KeyRow): Pick<ThingProps, "lanes" | "phone"> {
  const says = revoked !== null ? `Revoked ${date(revoked)}` : `Ended ${date(expires!)}`;
  return { lanes: [["Last used", null], ["Life", null], ["Ends", says]], phone: { end: says } };
}

function KeysPage() {
  const asked = useFn(keysPageFn, undefined, { refetchInterval: false });
  const page = (data?: Keys) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

function Page({ data }: { data: Keys | undefined }) {
  const { at: { key: at }, step } = useAddress(Route);
  const now = useNow();
  const plan = usePlan("keys", data && { isMany: data.keys.length > FEW, stopped: data.keys.some((key) => hasStopped(key, now)) }, { isMany: false, stopped: false });
  const [text, setText] = useState("");
  const show = (key: string | undefined) => step({ key });
  const wanted = useDeferredValue(text).trim().toLowerCase();
  const found = data?.keys
    .filter((key) => [key.name, key.prefix, whereOf(key, data.projects)].some((word) => word.toLowerCase().includes(wanted)))
    .toSorted((a, b) => (b.used ?? 0) - (a.used ?? 0));
  const [inUse, gone] = [found?.filter((key) => !hasStopped(key, now)), found?.filter((key) => hasStopped(key, now))];
  const isNone = inUse?.length === 0 && !wanted;
  const here = data?.keys.find(({ id }) => id === at);
  const thing = (key: KeyRow): ThingProps => {
    const [isGone, does] = [hasStopped(key, now), doesOf(key)];
    const { lanes, phone } = isGone ? stopped(key) : working(key, now);
    return { icon: isGone ? "key" : iconOf(key, does), tone: isGone ? "quiet" : undefined, name: key.name, under: isGone ? didOf(does) : does, lanes: [["Where", whereOf(key, data!.projects)], ...lanes!], phone, open: () => show(key.id) };
  };
  const things = (label: string, rows: KeyRow[] | undefined) => <Things label={label} rows={rows} rowId={({ id }) => id} lanes={LANES} height={66} icon="key" thing={thing} />;
  return (
    <Sheet>
      {plan.isMany && <BarTools><Field label="Find a key" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></BarTools>}
      {!isNone && <BarNew whole onPress={() => show("new")}>Add a key</BarNew>}
      <Block kind="key" title="In use" meta={inUse?.length || undefined}>
        {!inUse || inUse.length ? things("Keys in use", inUse) : <NothingYet icon="key" action={isNone ? <Button kind="primary" onClick={() => show("new")}>Add a key</Button> : <Button onClick={() => setText("")}>Show all</Button>}>{isNone ? (data!.hadOne ? "No key in use" : "No key yet") : `No key matches "${text.trim()}"`}</NothingYet>}
      </Block>
      {(gone ? gone.length > 0 : plan.stopped) && <Block kind="pause" title="Stopped" meta={gone?.length}>{things("Keys that stopped", gone)}</Block>}
      {data && at === "new" && <NewKey data={data} onClose={() => show(undefined)} />}
      {data && here && <KeyDialog key={here.id} row={here} data={data} onClose={() => show(undefined)} />}
    </Sheet>
  );
}
