import type { ProviderBoard, ProviderRow } from "@server/api/providers.ts";
import { providerBoardFn } from "@web/fns/providers.ts";
import { useState } from "react";
import { useScoped } from "@web/lib/api.ts";
import { narrowed } from "@web/lib/bars.ts";
import { useFirst } from "@web/lib/first.ts";
import { useGo } from "@web/lib/go.tsx";
import { at as when, count, length, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, type Asked, Bars, Block, type Columns, columnsOf, Field, Ident, OneLine, Read, Split, Table, Unmatched } from "../kit/index.ts";
import { useSlim, useWide } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { ProviderRead } from "./provider-read.tsx";
import { providerOf } from "./provider.tsx";
import type { ProviderSearch } from "./search.ts";

/** Every provider on the left, those in trouble first, and one of them read on the right: the one that is asked for, or else the first. Where there is room for one of the two, it is the list, then the provider. */
export function ProvidersConsole({ host, at, step, set }: { host?: string } & Lists) {
  const slim = useSlim();
  const asked = useScoped(providerBoardFn, {});
  // With nothing in the period, those that were called lately are still there.
  const [now] = useState(() => Date.now());
  const isIdle = asked.data?.providers.length === 0;
  const known = useScoped(providerBoardFn, { from: now - MONTH, to: now }, { enabled: isIdle, refetchInterval: false, staleTime: Infinity });
  const isNone = isIdle && (known.isError || known.data?.providers.length === 0);
  const board = isIdle && !isNone ? known.data : asked.data;
  const { env, services } = useScope();
  const first = useFirst(`${env} ${services}`, board?.providers[0]?.host);
  const read = host ?? (slim ? undefined : first);
  const page = <Split label="Providers" wide="third" lead={<ProviderList asked={asked} board={board} isIdle={isIdle && !isNone} selected={read} at={at} set={set} />} open={host !== undefined}><ProviderRead host={read} isChosen={host !== undefined} at={at} step={step} /></Split>;
  return isNone && !host ? <Nothing one="call to a provider" part="call" kind="provider" waiting={page} /> : page;
}

/** A client that nothing follows is known by its name alone. */
const addressOf = (host: string, name: string) => (host === name ? "no address" : host);
const row = columnsOf<ProviderRow>();
const COLUMNS: Columns<ProviderRow> = [row.accessor("name", { header: "Provider", cell: ({ row: { original } }) => <Row provider={original} />, meta: { width: "minmax(0, 1fr)", waits: "drawn" } })];

const known = columnsOf<ProviderRow>();
/** Nobody called them in the period: when somebody last did. */
const KNOWN: Columns<ProviderRow> = [
  known.accessor("name", { header: "Provider", enableSorting: false, cell: ({ row: { original: { name, named, shared, host } } }) => (named ? <Read>{shared ? `${name}, ${addressOf(host, name)}` : name}</Read> : <Ident as="address">{name}</Ident>), meta: { width: "minmax(120px, 1fr)", waits: "name" } }),
  known.accessor("last", { header: "Last", enableSorting: false, cell: (cell) => when(cell.getValue()), meta: { width: "96px", align: "end" } }),
];

/** Its name, how many calls and how long one takes, over its calls and those that failed. */
function Row({ provider: { name, named, shared, host, p95, asked, refused, failed, calls, trouble } }: { provider: ProviderRow }) {
  // What failed is never cut: in a narrow list the bars say how many calls there were, and the page beside it the whole address.
  const isWide = useWide();
  return <OneLine name={named ? <Read>{name}</Read> : <Ident as="address">{isWide ? name : name.replace(/^api\./, "")}</Ident>} note={[failed >= 0.01 && `${share(failed)} failed`, shared && addressOf(host, name)].filter(Boolean).join(", ")} bad={trouble !== null} count={isWide && count(calls)} figure={<Amount>{length(p95)}</Amount>}><Bars values={narrowed(asked, 28)} bad={failed > 0 ? narrowed(refused, 28) : undefined} /></OneLine>;
}

const MONTH = 30 * 86_400_000;
/** Longer than a screen, a list is searched. */
const SCREEN = 12;
type Lists = { at: ProviderSearch; step: (patch: ProviderSearch) => void; set: (patch: ProviderSearch) => void };
function ProviderList({ asked, board, isIdle, selected, at: { find = "" }, set }: Omit<Lists, "step"> & { asked: Asked<unknown>; board: ProviderBoard | undefined; /** It is of the last 30 days: the period has none. */ isIdle: boolean; selected: string | undefined }) {
  const go = useGo();
  const [text, setText] = useState(find);
  const words = text.trim().toLowerCase();
  const all = board?.providers;
  const rows = all?.filter(({ name, host }) => `${name} ${host}`.toLowerCase().includes(words));
  const type = (next: string) => { setText(next); set({ find: next.trim() || undefined }); };
  return (
    <Block list kind="provider" title="Providers" meta={isIdle ? all && "30 days" : all && all.length > 0 && count(all.length)} actions={(words || (all?.length ?? 0) > SCREEN) && <Field label="Find a provider" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={type} />}>
      <Table key={`${words && "found"}${isIdle && "known"}`} label="Providers" bare pair={isIdle ? undefined : "drawn"} of={all?.length === 0 ? undefined : asked} columns={isIdle ? KNOWN : COLUMNS} rows={all?.length ? rows : undefined} rowId={({ host }) => host} selected={selected} onSelect={(host) => go(toOf(providerOf(host)).to, { find: text.trim() || undefined })} empty={<Unmatched text={text.trim()} onClear={() => type("")} />} />
    </Block>
  );
}
