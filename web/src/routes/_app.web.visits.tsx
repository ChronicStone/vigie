import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { VisitWhich } from "@server/api/web-types.ts";
import { visitListFn } from "@web/fns/web.ts";
import { useAddress } from "@web/lib/address.ts";
import { lastOf } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { Bar, Block, Field, None, Split, Table, Tabs, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { BarServices } from "../shell/bar.tsx";
import { useTyped } from "../shell/typed.ts";
import { Facts, NoVisit } from "../web/around.tsx";
import { VisitRail } from "../web/visit.tsx";
import { columnsFor } from "../web/visits.tsx";
import { only as facts, withFact } from "../web/words.tsx";

const search = z.object({
  /** A page, a person or a button. */
  q: z.coerce.string().optional().catch(undefined),
  which: z.enum(["error", "done", "here"]).optional().catch(undefined),
  /** Only the visits that have this: { country: "FR" }. */
  only: facts,
  /** The flow whose end is told apart. */
  flow: z.string().optional().catch(undefined),
  /** The visit in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/web/visits")({ validateSearch: search, staticData: { tools: ["services", "period"] }, component: Visits });

const NOBODY = { error: "Nobody met an error", done: "Nobody came to the end", here: "Nobody here now" } as const;

function Visits() {
  const { at: { q = "", which, only, flow, at }, step, set } = useAddress(Route);
  const { params } = useScope();
  /** The rail is a sheet, and nothing is chosen until it is open. */
  const isSheet = useSlim();
  const [text, setText] = useTyped(q, "at");
  const [open, setOpen] = useState(false);
  const question = { ...params, only, flow, which, q: q.trim() || undefined };
  const key = ["visits", question] as const;
  const { hasNextPage, isFetchingNextPage, fetchNextPage, ...asked } = useInfiniteQuery({
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => visitListFn({ data: { ...question, after: pageParam }, signal }),
    getNextPageParam: (last) => last.next ?? undefined,
    placeholderData: lastOf(key, ["which", "only", "flow", "q"]),
    // Whoever reads further down keeps what they read.
    refetchInterval: ({ state }) => (state.data?.pages[1] ? false : 30_000),
  });
  const first = asked.data?.pages[0];
  const rows = useMemo(() => asked.data?.pages.flatMap((page) => page.rows), [asked.data]);
  const { end, isSeveral, isEmpty } = usePlan("visits", first && { end: first.end, isSeveral: first.sites.length > 1, isEmpty: first.counts.all === 0 }, { end: "", isSeveral: false, isEmpty: false });
  const isError = which === "error";
  const columns = useMemo(() => columnsFor({ end, isError, isSeveral }), [end, isSeveral, isError]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.[0];
  const kinds: { value: VisitWhich | "all"; label: string; count?: number }[] = [{ value: "all", label: "All", count: first?.counts.all }, { value: "error", label: "Met an error", count: first?.counts.error }, ...(end === null ? [] : [{ value: "done" as const, label: end || "Paid", count: first?.counts.done ?? undefined }]), { value: "here", label: "Here now", count: first?.here }];
  const all = () => { setText(""); step({ q: undefined, which: undefined, only: undefined }); };
  const empty = q ? <Unmatched text={q} onClear={all} /> : which ? <None why={{ is: "calm", says: NOBODY[which] }} kind="person" /> : first && <NoVisit of={first} only={only} onAll={all} />;
  return (
    <Split label="This visit" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here || (!rows && !asked.error && !isEmpty) ? <VisitRail of={here} flow={flow} end={end} /> : null}>
      <BarServices of={first?.sites} />
      <Block
        list
        title="Visits"
        tabs={<Tabs label="Which visits" waiting={!first} value={which ?? "all"} onChange={(next) => step({ which: next === "all" ? undefined : next, at: undefined })} tabs={kinds} />}
        actions={<Field label="Find a visit" hideLabel icon="search" type="search" placeholder="A page, a person, a button" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />}
      >
        {(only || (first && first.sample !== null)) && (
          <Bar>
            {first && first.sample !== null && <Tag tone="quiet">Only a part is heard</Tag>}
            <Facts of={only} onOnly={(fact) => step({ only: withFact(only, fact, undefined), at: undefined })} />
          </Bar>
        )}
        <Table
          key={`${which} ${q}`}
          of={asked}
          label="Visits"
          columns={columns}
          rows={rows}
          rowId={(one) => one.id}
          bare
          pair
          selected={isSheet && !open ? undefined : here?.id}
          onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }}
          empty={empty}
        />
      </Block>
    </Split>
  );
}
