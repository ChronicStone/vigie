import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { VisitWhich } from "@server/api/web-types.ts";
import { visitListFn } from "@web/fns/web.ts";
import { useAddress } from "@web/lib/address.ts";
import { lastOf } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { Bar, Block, None, Split, Table, Tabs, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { BarServices, BarTools } from "../shell/bar.tsx";
import { useBefore } from "../shell/before.ts";
import { Find } from "../shell/find.tsx";
import { Facts, NoVisit } from "../web/around.tsx";
import { only as facts } from "../web/search.ts";
import { useVisit, VisitAbout, VisitRead } from "../web/visit.tsx";
import { columnsFor, wholeOf } from "../web/visits.tsx";
import { withFact } from "../web/words.tsx";

const search = z.object({
  /** A page, a person or a button. */
  q: z.coerce.string().optional().catch(undefined),
  which: z.enum(["error", "done", "here"]).optional().catch(undefined),
  /** Only the visits that have this: { country: "FR" }. */
  only: facts,
  /** The flow whose end is told apart. */
  flow: z.string().optional().catch(undefined),
  /** The visit that is read. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/web/visits")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: Visits });

/** So many visits are seen before the list is scrolled. */
const IN_SIGHT = 6;
const NOBODY = { error: "Nobody met an error", done: "Nobody came to the end", here: "Nobody here now" } as const;

function Visits() {
  const { at: { q = "", which, only, flow, at }, step, set } = useAddress(Route);
  const { params, live } = useScope();
  const slim = useSlim();
  const question = { ...params, only, flow, which, q: q.trim() || undefined };
  const key = ["visits", question] as const;
  const { hasNextPage, isFetchingNextPage, fetchNextPage, ...asked } = useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => visitListFn({ data: { ...question, after: pageParam }, signal }),
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: lastOf(key, ["which", "only", "flow", "q"]),
    // Whoever reads further down keeps what they read.
    refetchInterval: ({ state }) => (state.data?.pages[1] ? false : live ? 5000 : 30_000),
  });
  const first = asked.data?.pages[0];
  const rows = useMemo(() => asked.data?.pages.flatMap((page) => page.rows), [asked.data]);
  const { end, isSeveral, isEmpty } = usePlan("visits", first && { end: first.end, isSeveral: first.sites.length > 1, isEmpty: first.counts.all === 0 }, { end: "", isSeveral: false, isEmpty: false });
  const isError = which === "error";
  const isRead = first !== undefined;
  const before = useBefore(visitListFn, {}, { part: "event", isEmpty: first?.counts.all === 0 && !q && !which && !only });
  const now = before?.period.to ?? params.to;
  const read = before?.data ?? first;
  const whole = useMemo(() => wholeOf(read?.rows ?? [], now), [read, now]);
  const columns = useMemo(() => columnsFor({ end, isError, isSeveral, whole, now }), [end, isSeveral, isError, whole, now]);
  // Nothing chosen: the last that met an error is read, or else of those in sight the one that saw most. It stays when others come.
  const view = JSON.stringify([q, which, only]);
  const [picked, setPicked] = useState<{ view: string; id: string } | null>(null);
  if (rows?.[0] && !asked.isPlaceholderData && (picked?.view !== view || !rows.some(({ id }) => id === picked.id))) setPicked({ view, id: (rows.find(({ error }) => error) ?? rows.slice(0, IN_SIGHT).toSorted((a, b) => b.pages.length - a.pages.length)[0]!).id });
  const here = rows?.find(({ id }) => id === (at ?? picked?.id)) ?? rows?.[0];
  const visit = useVisit(here, flow);
  const kinds: { value: VisitWhich | "all"; label: string; count?: number }[] = [{ value: "all", label: "All", count: first?.counts.all }, { value: "error", label: "Met an error", count: first?.counts.error }, ...(end === null ? [] : [{ value: "done" as const, label: end || "Paid", count: first?.counts.done ?? undefined }]), { value: "here", label: "Here now", count: first?.here }];
  const all = () => { step({ q: undefined, which: undefined, only: undefined }); };
  const empty = q ? <Unmatched text={q} onClear={all} /> : which ? <None why={{ is: "calm", says: NOBODY[which] }} kind="person" /> : first && <NoVisit of={first} only={only} onAll={all} />;
  const about = <VisitAbout key={here?.id} of={here} asked={visit} />;
  const list = (
    <>
      <Block list title="Visits" tabs={<Tabs label="Which visits" waiting={!first} value={which ?? "all"} onChange={(next) => step({ which: next === "all" ? undefined : next, at: undefined })} tabs={kinds} />}>
        {(only || (first && first.sample !== null)) && (
          <Bar>
            {first && first.sample !== null && <Tag tone="quiet">Only a part is heard</Tag>}
            <Facts of={only} onOnly={(fact) => step({ only: withFact(only, fact, undefined), at: undefined })} />
          </Bar>
        )}
        <Table
          key={view}
          of={asked}
          label="Visits"
          columns={columns}
          rows={rows}
          before={before && { rows: before.data.rows, says: before.says }}
          rowId={(one) => one.id}
          bare
          pair="drawn"
          selected={slim ? undefined : here?.id}
          onSelect={(id) => set({ at: id })}
          onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }}
          empty={empty}
        />
      </Block>
      {!slim && (here || !isRead) && about}
    </>
  );
  return (
    <>
      <BarServices of={first?.sites} />
      <BarTools><Find what="Find a visit" q={q} clears={["at"]} /></BarTools>
      <Split label="Visits" lead={list} wide="half" open={at !== undefined}>
        {(here || (!isRead && !asked.error && !isEmpty)) && <><VisitRead of={here} asked={visit} end={end} onClose={slim ? () => set({ at: undefined }) : undefined} />{slim && about}</>}
      </Split>
    </>
  );
}
