import type { ProviderBoard, ProviderRow } from "@server/api/providers.ts";
import { providerBoardFn } from "@web/fns/providers.ts";
import { useState } from "react";
import { useScoped } from "@web/lib/api.ts";
import { narrowed } from "@web/lib/bars.ts";
import { useGo } from "@web/lib/go.tsx";
import { length, share, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { type Asked, Bar, Block, type Columns, columnsOf, Field, Ident, MiniBars, Read, Split, Table, Tabs, TwoLines, Unmatched } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { newAt } from "./plan.ts";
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
  const page = <Split label="Providers" lead={<ProviderList asked={asked} board={asked.data} selected={read} at={at} step={step} set={set} />} open={host !== undefined}><ProviderRead host={read} isChosen={host !== undefined} at={at} step={step} /></Split>;
  return asked.data?.providers.length === 0 && !host ? <Nothing one="call to a provider" part="call" kind="provider" waiting={page} /> : page;
}

const row = columnsOf<ProviderRow>();
const COLUMNS: Columns<ProviderRow> = [row.accessor("name", { header: "Provider", cell: ({ row: { original } }) => <Row provider={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];

/** Its name and how long it takes, over its calls. In trouble, over those that failed. */
function Row({ provider: { name, named, p95, asked, refused, failed, calls, since, trouble } }: { provider: ProviderRow }) {
  const said = trouble ? `${share(failed)} failed` : since ? newAt(since) : times(calls, "call");
  return <TwoLines name={named ? <Read>{name}</Read> : <Ident as="address">{name}</Ident>} figure={<Read>{length(p95)}</Read>} under={<MiniBars values={narrowed(trouble ? refused : asked)} bad={trouble !== null} height={12} />} aside={said} bad={trouble !== null} />;
}

type Lists = { at: ProviderSearch; step: (patch: ProviderSearch) => void; set: (patch: ProviderSearch) => void };
function ProviderList({ asked, board, selected, at: { only, find = "" }, step, set }: Lists & { asked: Asked<unknown>; board: ProviderBoard | undefined; selected: string | undefined }) {
  const go = useGo();
  const [text, setText] = useState(find);
  const words = text.trim().toLowerCase();
  const all = board?.providers;
  const failing = all?.filter(({ trouble }) => trouble);
  const rows = (only ? failing : all)?.filter(({ name, host }) => `${name} ${host}`.toLowerCase().includes(words));
  const type = (next: string) => { setText(next); set({ find: next.trim() || undefined }); };
  return (
    <Block list title="Providers" tabs={<Tabs label="Providers" waiting={!board} value={only ?? "all"} onChange={(next) => step({ only: next === "all" ? undefined : next })} tabs={[{ value: "all", label: "All", count: all?.length }, { value: "failing", label: "Failing", count: failing?.length }]} />}>
      <Bar><Field label="Find a provider" hideLabel icon="search" type="search" placeholder="Find a provider" shortcut="/" value={text} onValueChange={type} /></Bar>
      <Table key={`${only} ${words && "found"}`} label="Providers" bare pair of={asked} columns={COLUMNS} rows={rows} rowId={({ host }) => host} selected={selected} onSelect={(host) => go(toOf(providerOf(host)).to, { only, find: text.trim() || undefined })} empty={words ? <Unmatched text={text.trim()} onClear={() => type("")} /> : "No provider fails"} />
    </Block>
  );
}
