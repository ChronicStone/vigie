import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { Marker } from "@server/api/markers.ts";
import type { ReleasePage, ReleaseRow } from "@server/api/releases.ts";
import { releaseListFn, releasePageFn } from "@web/fns/releases.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { clock, day, weekday } from "@web/lib/say.ts";
import { envLabel, useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, CopyLine, columnsOf, Empty, Figures, Hole, Ident, Name, Named, Split, Table, toCome, Unmatched, usePlan, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { AroundBars } from "../services/around.tsx";
import { AddMarker, MARKER, MarkerRail } from "../services/marker.tsx";
import { allCallsOf, Broken, brokenPlan, factsOf, MadeBy, releaseOf, VerdictTag, verdictOf, type BrokenPlan } from "../services/release.tsx";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";

const search = z.object({
  q: z.string().optional().catch(undefined),
  /** The release or the marker in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/services/releases/")({ validateSearch: search, staticData: { tools: ["services"] }, component: ReleasesPage });

type Row = { id: string; at: number; by: string; name: string } & ({ release: ReleaseRow; marker?: undefined } | { release?: undefined; marker: Marker & { id: string } });

const row = columnsOf<Row>();
const columnsFor = (isSigned: boolean, narrow: boolean): Columns<Row> => [
  row.accessor("at", { header: "At", enableSorting: false, cell: (cell) => clock(cell.getValue()), meta: { width: "76px", phone: "minmax(76px, 1fr)", waits: "word" } }),
  row.accessor("name", {
    header: "Release", enableSorting: false, meta: { width: "minmax(240px, 1fr)", phone: "under", waits: "name" },
    cell: ({ row: { original: { id, release, marker, name } } }) => {
      if (marker) return <Named kind={MARKER[marker.kind].kind}>{name}</Named>;
      const isBad = release.broke > 0 && release.now;
      return name ? <Named kind="release" bad={isBad}>{name}</Named> : <Name of={releaseOf(id)} plain bad={isBad} />;
    },
  }),
  ...(isSigned ? [row.accessor("by", { header: "By", enableSorting: false, meta: { width: "112px", phone: false as const, roomy: true } })] : []),
  row.accessor((one) => one.release?.broke ?? -1, { id: "broke", header: "Verdict", enableSorting: false, cell: ({ row: { original: { release } } }) => release && (verdictOf(release) ? <VerdictTag of={release} /> : "Broke nothing"), meta: { width: "136px", phone: "136px", align: narrow ? "end" : undefined, waits: "word" } }),
  row.accessor((one) => one.id, { id: "around", header: "Failed around it", enableSorting: false, cell: ({ row: { original: { release } } }) => release && !release.silent && <AroundBars {...release} />, meta: { width: "132px", phone: false, waits: "bar" } }),
];
const DAY = 86_400_000;
function dayNamed(at: number, now = Date.now()) {
  const days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / DAY);
  return days < 2 ? (days < 1 ? "Today" : "Yesterday") : days < 7 ? weekday(at) : `${weekday(at)} ${day(at)}`;
}

function ReleasesPage() {
  const { at: { q = "", at }, set } = useAddress(Route);
  const { env, params } = useScope();
  const show = useOpen();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const asked = useFn(releaseListFn, { env, services: params.services });
  const { data } = asked;
  const all = useMemo(() => data && [
    ...data.releases.map((release): Row => ({ id: release.version, at: release.at, by: release.by, name: release.title, release })),
    ...data.markers.map((marker): Row => ({ id: marker.id, at: marker.at, by: marker.by, name: marker.title, marker })),
  ].toSorted((a, b) => b.at - a.at), [data]);
  const { isSigned, mayMark } = usePlan("releases", data && { isSigned: all!.some(({ by }) => by), mayMark: data.mayMark }, { isSigned: true, mayMark: true });
  const columns = useMemo(() => columnsFor(isSigned, narrow), [isSigned, narrow]);
  const wanted = q.trim().toLowerCase();
  const rows = useMemo(() => all?.filter(({ id, name, by }) => `${id} ${name} ${by}`.toLowerCase().includes(wanted)), [all, wanted]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.find(({ release }) => release) ?? rows?.[0];
  const none = (rows && !here) || (asked.error && !data);
  return (
    <Split label="This release" open={open && here !== undefined} onClose={() => setOpen(false)} rail={none ? null : here?.marker ? <MarkerRail key={here.id} marker={here.marker} mayChange={data!.mayMark} /> : <Rail row={here?.release} />}>
      <BarTools>
        <Find what="Find a release" q={q} clears={["at"]} />
        {mayMark && (data ? <AddMarker /> : <Hole w={112} as="control" />)}
      </BarTools>
      <Block list title="Releases">
        <Table
          of={asked} label="Releases" tall columns={columns} rows={rows} rowId={({ id }) => id} group={(one) => dayNamed(one.at)}
          selected={here?.id} onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onOpen={(id) => { if (rows?.find((one) => one.id === id)?.release) show(releaseOf(id)); }}
          empty={q ? <Unmatched text={q} onClear={() => set({ q: undefined })} /> : <Empty kind="release" action={<CopyLine lang="bash">vigie deploy --service shop-api</CopyLine>}>{`No release from ${envLabel(env)} yet`}</Empty>}
        />
      </Block>
    </Split>
  );
}

/** How many of what it broke the rail has room for. */
const MOST = 4;
type Plan = { broken: BrokenPlan[]; calls: FigureToCome[]; facts: string[] };
/** What it broke stands over who made it: until it is known neither has its place. */
const FIRST: Plan = { broken: [], calls: ["Requests a minute", "Failed", "p95"].map((label) => ({ id: label, label })), facts: [] };
/** All its requests since it went out, each figure with what it was. */
const callsOf = (page: ReleasePage): Figure[] => (allCallsOf(page) ?? []).map(({ id, before, after }) => ({ id, label: id, value: after || "None", note: before && `was ${before}` }));
const planOf = (page: ReleasePage): Plan => ({ broken: page.broke.slice(0, MOST).map((one) => brokenPlan(one, true)), calls: toCome(callsOf(page)), facts: factsOf(page).map(([name]) => name) });

function Rail({ row: release }: { /** Left out while it is not known which. */ row: ReleaseRow | undefined }) {
  const { env } = useScope();
  const asked = useFn(releasePageFn, { env, version: release?.version ?? "" }, { enabled: release !== undefined });
  const plan = usePlan("release beside", asked.data && planOf(asked.data), FIRST);
  return <Answer of={asked} waiting={<Beside row={release} plan={plan} />}>{(page) => <Beside row={release} page={page} plan={plan} />}</Answer>;
}
/** What the list says of it is there before its own answer. */
function Beside({ row: release, page, plan }: { row: ReleaseRow | undefined; page?: ReleasePage; plan: Plan }) {
  const to = release && toOf(releaseOf(release.version));
  return (
    <>
      <Block kind="release" tone={release?.broke && release.now ? "bad" : undefined} title={release ? <Ident as="release">{release.version}</Ident> : <Hole w={88} />} link={to && <Go {...to} />} tag={release ? <VerdictTag of={release} /> : <Hole w={72} as="tag" />} actions={to && <ButtonLink render={<Go {...to} />}>Open</ButtonLink>}>
        {plan.calls.length > 0 && (page ? <Figures label="All requests" figures={callsOf(page)} /> : <Figures label="All requests" waiting figures={plan.calls} />)}
      </Block>
      {plan.broken.map((each, nth) => <Broken key={nth} nth={nth} one={page?.broke[nth]} plan={each} now={page?.now ?? false} short />)}
      {(page || plan.facts.length > 0) && <MadeBy page={page} waiting={plan.facts} />}
    </>
  );
}
