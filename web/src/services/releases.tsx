import type { Marker } from "@server/api/markers.ts";
import type { ReleaseRow } from "@server/api/releases.ts";
import { releaseListFn } from "@web/fns/releases.ts";
import { lazy, Suspense, useMemo } from "react";
import { useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { clock, day, length } from "@web/lib/say.ts";
import { envLabel, useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Block, CopyLine, columnsOf, Empty, Hole, Ident, Named, Sides, Split, Table, Tag, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { useNarrow, useSlim, useWide } from "../kit/media.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { AddMarker, MARKER } from "./marker.tsx";
import { releaseOf } from "./release.tsx";
import { ReleaseRead } from "./release-read.tsx";

/** Few releases have a marker among them that somebody reads. */
const MarkerRail = lazy(() => import("./marker-rail.tsx"));

/** `at`: the marker that is read. A release has its own address. */
export type ReleaseSearch = { q?: string; at?: string };
type Row = { id: string; at: number; /** The first of its day says which day. */ day: string; by: string; name: string; release?: ReleaseRow; marker?: Marker & { id: string } };

const row = columnsOf<Row>();
/** `most`: how long the bars are, against the slowest of the list. In a narrow list they leave their room to the figure. On a phone of 360 px the others are as wide as what they say. */
const columnsFor = (most: number, isWide: boolean, isPhone: boolean): Columns<Row> => [
  row.accessor("at", { header: "Out", enableSorting: false, cell: ({ row: { original: { day, at } } }) => `${day} ${clock(at)}`.trim(), meta: { width: isPhone ? "116px" : "125px", align: "end", quiet: true, waits: "word" } }),
  row.accessor("name", { header: "Release", enableSorting: false, cell: ({ row: { original } }) => <Called of={original} />, meta: { width: isPhone ? "minmax(0, 1fr)" : "minmax(151px, 1fr)", waits: "name" } }),
  ...(!isWide ? [] : [row.accessor((one) => one.id, { id: "sides", header: "Before, since", enableSorting: false, cell: ({ row: { original: { release } } }) => release && release.p95.after > 0 && <Sides {...release.p95} of={most} />, meta: { width: "minmax(72px, 0.6fr)", waits: "bar", spare: true } })]),
  row.accessor((one) => one.release?.p95.after ?? 0, { id: "p95", header: "p95", enableSorting: false, cell: (cell) => cell.getValue() > 0 && <strong><Amount>{length(cell.getValue())}</Amount></strong>, meta: { width: isPhone ? "76px" : "84px", align: "end" } }),
];
/** What it broke while it still runs, or that it is the one that runs. */
function Called({ of: { id, name, release, marker } }: { of: Row }) {
  // Its name is a sentence: the list says what it was, and the name is read whole beside it.
  if (marker) return <span title={name}><Named kind={MARKER[marker.kind].kind}>{MARKER[marker.kind].label}</Named></span>;
  if (!release) return name;
  // A space with nothing after it would run into the next figure when the row is read aloud.
  return <><span title={name}><Ident>{shortRelease(id)}</Ident></span>{release.now && <> {release.broke > 0 ? <Tag tone="bad">{`Broke ${release.broke}`}</Tag> : <Tag tone="good">Live</Tag>}</>}</>;
}

/** Every release on the left with how long a request took before it and since, and one of them read on the right: the one that is asked for, or else the last. What people marked stands among them. */
export function ReleasesConsole({ version, at: { q = "", at }, set }: { version?: string; at: ReleaseSearch; set: (patch: ReleaseSearch) => void }) {
  const { env, params } = useScope();
  const go = useGo();
  const slim = useSlim();
  const isWide = useWide();
  const isPhone = useNarrow();
  const asked = useFn(releaseListFn, { env, services: params.services });
  const { data } = asked;
  const all = useMemo(() => data && [
    ...data.releases.map((release): Omit<Row, "day"> => ({ id: release.version, at: release.at, by: release.by, name: release.title, release })),
    ...data.markers.map((marker): Omit<Row, "day"> => ({ id: marker.id, at: marker.at, by: marker.by, name: marker.title, marker })),
  ].toSorted((a, b) => b.at - a.at), [data]);
  const { mayMark } = usePlan("releases", data && { mayMark: data.mayMark }, { mayMark: true });
  const wanted = q.trim().toLowerCase();
  const rows = useMemo(() => all?.filter(({ id, name, by }) => `${id} ${name} ${by}`.toLowerCase().includes(wanted)).map((one, i, shown): Row => ({ ...one, day: i > 0 && day(shown[i - 1]!.at) === day(one.at) ? "" : day(one.at) })), [all, wanted]);
  const most = Math.max(1, ...(data?.releases ?? []).flatMap(({ p95 }) => [p95.before, p95.after]));
  const columns = useMemo(() => columnsFor(most, isWide, isPhone), [most, isWide, isPhone]);
  const marker = version === undefined ? all?.find(({ id }) => id === at)?.marker : undefined;
  const read = version ?? marker?.id ?? (slim ? undefined : data?.releases[0]?.version);
  const list = (
    <Block list kind="release" title="Releases" actions={mayMark && (data ? <AddMarker /> : <Hole w={112} as="control" />)}>
      <Table of={asked} label="Releases" tall columns={columns} rows={rows} rowId={({ id }) => id} selected={read}
        onSelect={(id) => (rows?.find((one) => one.id === id)?.marker ? go("/services/releases", { at: id, q: q || undefined }) : go(toOf(releaseOf(id)).to, { q: q || undefined }))}
        empty={q ? <Unmatched text={q} onClear={() => set({ q: undefined })} /> : <Empty kind="release" action={<CopyLine lang="bash">vigie deploy --service shop-api</CopyLine>}>{`No release from ${envLabel(env)} yet`}</Empty>} />
    </Block>
  );
  return (
    <>
      <BarTools><Find what="Find a release" q={q} /></BarTools>
      <Split label="Releases" wide lead={list} open={version !== undefined || marker !== undefined}>
        {marker ? <Suspense fallback={<Block title={marker.title} />}><MarkerRail key={marker.id} marker={marker} mayChange={data!.mayMark} /></Suspense> : !(data && !data.releases.length && !version) && <ReleaseRead version={read} isChosen={version !== undefined} />}
      </Split>
    </>
  );
}
