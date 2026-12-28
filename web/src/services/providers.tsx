import type { ProviderBoard, ProviderRow } from "@server/api/providers.ts";
import { providerBoardFn } from "@web/fns/providers.ts";
import { useState } from "react";
import { useScoped } from "@web/lib/api.ts";
import { narrowed } from "@web/lib/bars.ts";
import { useOpen } from "@web/lib/go.tsx";
import { length, share, times } from "@web/lib/say.ts";
import { type Asked, Block, type Columns, columnsOf, Ident, MiniBars, Read, Split, Table, TwoLines } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { newAt } from "./plan.ts";
import { ProviderRead } from "./provider-read.tsx";
import { providerOf } from "./provider.tsx";
import type { ProviderSearch } from "./search.ts";

/** Every provider on the left, those in trouble first, and one of them read on the right: the one that is asked for, or else the first. Where there is room for one of the two, it is the list, then the provider. */
export function ProvidersConsole({ host, at, step }: { host?: string; at: ProviderSearch; step: (patch: ProviderSearch) => void }) {
  const slim = useSlim();
  const asked = useScoped(providerBoardFn, {});
  const [first, setFirst] = useState<string>();
  // It stays the same while one reads, whatever gets into trouble meanwhile.
  if (!first && asked.data?.providers.length) setFirst(asked.data.providers[0]!.host);
  const read = host ?? (slim ? undefined : first);
  const page = <Split label="Providers" lead={<ProviderList asked={asked} board={asked.data} selected={read} />} open={host !== undefined}><ProviderRead host={read} isChosen={host !== undefined} at={at} step={step} /></Split>;
  return asked.data?.providers.length === 0 && !host ? <Nothing one="call to a provider" part="call" kind="provider" waiting={page} /> : page;
}

const row = columnsOf<ProviderRow>();
const COLUMNS: Columns<ProviderRow> = [row.accessor("name", { header: "Provider", cell: ({ row: { original } }) => <Row provider={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];

/** Its name and how long it takes, over its calls. In trouble, over those that failed. */
function Row({ provider: { name, named, p95, asked, refused, failed, calls, since, trouble } }: { provider: ProviderRow }) {
  const said = trouble ? `${share(failed)} failed` : since ? newAt(since) : times(calls, "call");
  return <TwoLines name={named ? <Read>{name}</Read> : <Ident as="address">{name}</Ident>} figure={<Read>{length(p95)}</Read>} under={<MiniBars values={narrowed(trouble ? refused : asked)} bad={trouble !== null} height={12} />} aside={said} bad={trouble !== null} />;
}

function ProviderList({ asked, board, selected }: { asked: Asked<unknown>; board: ProviderBoard | undefined; selected: string | undefined }) {
  const open = useOpen();
  return <Block list title="Providers"><Table label="Providers" bare pair of={asked} columns={COLUMNS} rows={board?.providers} rowId={({ host }) => host} selected={selected} onSelect={(host) => open(providerOf(host))} empty="" /></Block>;
}
