import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import type { VisitWhich } from "@server/api/web-types.ts";
import { visitListFn } from "@web/fns/web.ts";
import { useAddress } from "@web/lib/address.ts";
import { lastOf } from "@web/lib/api.ts";
import { count } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { Bar, Block, Field, None, Segmented, Split, Table, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarServices } from "../shell/bar.tsx";
import { useTyped } from "../shell/typed.ts";
import { Facts, HereNow, NoVisit } from "../web/around.tsx";
import { VisitRail } from "../web/visit.tsx";
import { columnsFor, twoFor } from "../web/visits.tsx";
import css from "../web/web.module.css";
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
  const narrow = useNarrow();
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
  const columns = useMemo(() => (narrow ? twoFor({ end, isError }) : columnsFor({ end, isError, isSeveral })), [narrow, end, isSeveral, isError]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.[0];
  const found = which === "here" ? first?.here : first?.counts[which ?? "all"];
  const kinds: { value: VisitWhich | "all"; label: string }[] = [{ value: "all", label: "All" }, { value: "error", label: "Met an error" }, ...(end === null ? [] : [{ value: "done" as const, label: end || "Paid" }]), ...(which === "here" ? [{ value: "here" as const, label: "Here now" }] : [])];
  const all = () => { setText(""); step({ q: undefined, which: undefined, only: undefined }); };
  const empty = q ? <Unmatched text={q} onClear={all} /> : which ? <None why={{ is: "calm", says: NOBODY[which] }} kind="person" /> : first && <NoVisit of={first} only={only} onAll={all} />;
  return (
    <Split label="This visit" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here || (!rows && !asked.error && !isEmpty) ? <VisitRail of={here} flow={flow} end={end} /> : null}>
      <BarServices of={first?.sites} />
      <HereNow n={first?.here} />
      <Block list title="Visits">
        <Bar end={<Segmented label="Which visits" value={which ?? "all"} onChange={(next) => step({ which: next === "all" ? undefined : next, at: undefined })} options={kinds} />}>
          <Field label="Find a visit" hideLabel icon="search" type="search" placeholder="A page, a person, a button" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
          {!narrow && found !== undefined && found !== null && <span className={css.quiet}>{count(found)}</span>}
          {first && first.sample !== null && <Tag tone="quiet">Only a part is heard</Tag>}
          <Facts of={only} onOnly={(fact) => step({ only: withFact(only, fact, undefined), at: undefined })} />
        </Bar>
        <Table
          key={`${which} ${q}`}
          of={asked}
          label="Visits"
          columns={columns}
          rows={rows}
          rowId={(one) => one.id}
          bare={narrow}
          selected={isSheet && !open ? undefined : here?.id}
          onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }}
          empty={empty}
        />
      </Block>
    </Split>
  );
}
