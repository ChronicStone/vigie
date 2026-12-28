import type { ProviderBoard, ProviderRow } from "@server/api/providers.ts";
import { providerBoardFn } from "@web/fns/providers.ts";
import { useState } from "react";
import { useScoped } from "@web/lib/api.ts";
import { narrowed } from "@web/lib/bars.ts";
import { useGo } from "@web/lib/go.tsx";
import { count, length, share } from "@web/lib/say.ts";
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
  const [first, setFirst] = useState<string>();
  // It stays the same while one reads, whatever gets into trouble meanwhile.
  if (!first && asked.data?.providers.length) setFirst(asked.data.providers[0]!.host);
  const read = host ?? (slim ? undefined : first);
  const page = <Split label="Providers" wide="third" lead={<ProviderList asked={asked} board={asked.data} selected={read} at={at} set={set} />} open={host !== undefined}><ProviderRead host={read} isChosen={host !== undefined} at={at} step={step} /></Split>;
  return asked.data?.providers.length === 0 && !host ? <Nothing one="call to a provider" part="call" kind="provider" waiting={page} /> : page;
}

const row = columnsOf<ProviderRow>();
const COLUMNS: Columns<ProviderRow> = [row.accessor("name", { header: "Provider", cell: ({ row: { original } }) => <Row provider={original} />, meta: { width: "minmax(0, 1fr)", waits: "drawn" } })];

/** Its name, how many calls and how long one takes, over its calls and those that failed. */
function Row({ provider: { name, named, p95, asked, refused, failed, calls, trouble } }: { provider: ProviderRow }) {
  // What failed is never cut: in a narrow list the bars say how many calls there were, and the page beside it the whole address.
  const isWide = useWide();
  return <OneLine name={named ? <Read>{name}</Read> : <Ident as="address">{isWide ? name : name.replace(/^api\./, "")}</Ident>} note={failed >= 0.01 && `${share(failed)} failed`} bad={trouble !== null} count={isWide && count(calls)} figure={<Amount>{length(p95)}</Amount>}><Bars values={narrowed(asked, 28)} bad={failed > 0 ? narrowed(refused, 28) : undefined} /></OneLine>;
}

/** Longer than a screen, a list is searched. */
const SCREEN = 12;
type Lists = { at: ProviderSearch; step: (patch: ProviderSearch) => void; set: (patch: ProviderSearch) => void };
function ProviderList({ asked, board, selected, at: { find = "" }, set }: Omit<Lists, "step"> & { asked: Asked<unknown>; board: ProviderBoard | undefined; selected: string | undefined }) {
  const go = useGo();
  const [text, setText] = useState(find);
  const words = text.trim().toLowerCase();
  const all = board?.providers;
  const rows = all?.filter(({ name, host }) => `${name} ${host}`.toLowerCase().includes(words));
  const type = (next: string) => { setText(next); set({ find: next.trim() || undefined }); };
  return (
    <Block list kind="provider" title="Providers" meta={all && all.length > 0 && count(all.length)} actions={(words || (all?.length ?? 0) > SCREEN) && <Field label="Find a provider" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={type} />}>
      <Table key={words && "found"} label="Providers" bare pair="drawn" of={all?.length === 0 ? undefined : asked} columns={COLUMNS} rows={all?.length ? rows : undefined} rowId={({ host }) => host} selected={selected} onSelect={(host) => go(toOf(providerOf(host)).to, { find: text.trim() || undefined })} empty={<Unmatched text={text.trim()} onClear={() => type("")} />} />
    </Block>
  );
}
