import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { AuditLine } from "@server/api/audit-page.ts";
import { auditListFn } from "../fns/settings.ts";
import { Answer, Button, ButtonLink, Ends, Field, Hole, Nothing, CardPart, Cards, PixelIcon, Rows, Select, Tools, usePlan, type Column } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { lastOf } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { AuditDialog, KINDS } from "../settings/audit-dialog.tsx";
import { folded, type Lines } from "../settings/audit.ts";
import form from "../settings/form.module.css";
import { dayOf, hour } from "../settings/words.ts";

const search = z.object({
  is: z.enum(["access", "changes", "refused"]).optional().catch(undefined),
  /** A person, an agent or a key, by id. */
  who: z.string().optional().catch(undefined),
  /** 1 is today. */
  days: z.coerce.number().int().positive().max(3650).optional().catch(undefined),
  /** The line that is open. */
  line: z.coerce.number().int().optional().catch(undefined),
});
type Search = z.infer<typeof search>;
export const Route = createFileRoute("/_app/settings/audit")({ validateSearch: search, component: AuditPage });

const DAY = 86_400_000;
const EVERY = "";
const TIMES = [{ value: EVERY, label: "Any time" }, { value: "1", label: "Today" }, { value: "7", label: "7 days" }, { value: "30", label: "30 days" }, { value: "90", label: "90 days" }];

const COLUMNS: Column<Lines>[] = [
  { head: "Time", width: "68px", slim: "56px", cell: ({ line: { at } }) => <span className={form.quiet}>{hour(at)}</span> },
  { head: "What", width: "minmax(0, 1.2fr)", slim: "minmax(0, 1fr)", cell: ({ line: { did, result }, times }) => <span className={form.lit}>{did}{times.length > 1 && <em className={form.wrongly}>{`${times.length} times`}</em>}{result !== "done" && !/refused/i.test(did) && <em className={form.wrongly}>{result === "refused" ? "Refused" : "Failed"}</em>}</span> },
  { head: "To", width: "minmax(0, 1.2fr)", slim: "under", cell: ({ line: { to } }) => to && <span data-line="" title={to}><Ends>{to}</Ends></span> },
  { head: "Who", width: "minmax(0, 1fr)", mid: "minmax(0, 0.8fr)", slim: false, cell: ({ line: { by, who } }) => <span className={form.who}><PixelIcon kind={KINDS[by]} size={12.6} plain />{who}</span> },
  { head: "Where", width: "96px", mid: false, cell: ({ line }) => line.where },
];

function AuditPage() {
  const { at: { is, who, days, line }, step } = useAddress(Route);
  const { live } = useScope();
  const [text, setText] = useState("");
  const wanted = useDeferredValue(text.trim());
  const filter = { ...(is && { kind: is }), ...(who && { actor: who }), ...(days && { from: new Date().setHours(0, 0, 0, 0) - (days - 1) * DAY }), ...(wanted && { text: wanted }) };
  const asked = useInfiniteQuery({
    queryKey: ["audit", filter],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => auditListFn({ data: { ...filter, before: pageParam }, signal }),
    getNextPageParam: ({ next }) => next ?? undefined,
    placeholderData: lastOf(["audit", filter]),
    // Older pages stay as they are; only someone at the top is waiting for what is new.
    refetchInterval: ({ state }) => (live && (state.data?.pages.length ?? 0) < 2 ? 10_000 : false),
  });
  const first = asked.data?.pages[0];
  const actors = first?.actors ?? [];
  const exported = new URLSearchParams({ format: "csv", ...Object.fromEntries(Object.entries(filter).map(([key, value]) => [key, String(value)])) });
  const people = [...(who && !actors.some(({ id }) => id === who) ? [{ id: who, name: first?.rows[0]?.who ?? "One person" }] : []), ...actors];
  const byDay = (rows: readonly AuditLine[]) => [...Map.groupBy(rows, ({ at }) => dayOf(at))].map(([day, lines]) => ({ day, lines: folded(lines) }));
  // How many lines each day had, down to where nobody has scrolled yet.
  const plan = usePlan("audit", first && !Object.keys(filter).length ? { days: byDay(first.rows).map(({ lines }) => lines.length).slice(0, 12) } : undefined, { days: [6, 6] });
  const row = { bare: true, size: "check", most: Infinity, columns: COLUMNS, rowId: ({ line: { id } }: Lines) => String(id) } as const;
  const page = (rows?: readonly AuditLine[]) => (
    <Cards>
      <Tools end={<ButtonLink render={<a href={`/api/audit?${exported}`} download />}>Export</ButtonLink>}>
        <span className={form.find}><Field label="Find an action, a person" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></span>
        <span className={form.team}><Select label="What" hideLabel options={[{ value: EVERY, label: "Everything" }, { value: "access", label: "Access" }, { value: "changes", label: "Changes" }, { value: "refused", label: first?.refused ? `Refused ${count(first.refused)}` : "Refused" }]} value={is ?? EVERY} onChange={(next) => step({ is: (next || undefined) as Search["is"] })} /></span>
        <span className={form.team}><Select label="Who" hideLabel options={[{ value: EVERY, label: "Anyone" }, ...people.map(({ id, name }) => ({ value: id, label: name }))]} value={who ?? EVERY} onChange={(next) => step({ who: next || undefined })} /></span>
        <span className={form.team}><Select label="When" hideLabel options={days && !TIMES.some(({ value }) => value === String(days)) ? [...TIMES, { value: String(days), label: `${days} days` }] : TIMES} value={String(days ?? EVERY)} onChange={(next) => step({ days: next ? Number(next) : undefined })} /></span>
      </Tools>
      {!rows ? <div className={form.days}>{plan.days.length ? plan.days.map((n, i) => <CardPart key={i} title={<Hole w={56} />}><Rows {...row} label="What was done" rows={undefined} waiting={n} /></CardPart>) : <Nothing><Hole w={136} /></Nothing>}</div> : (
        <div className={form.days}>
          {byDay(rows).map(({ day, lines }) => (
            <CardPart key={day} title={day}><Rows {...row} label={`What was done, ${day}`} rows={lines} open={({ line: { id } }) => () => step({ line: id })} /></CardPart>
          ))}
          {!rows.length && <Nothing>{!Object.keys(filter).length ? "Nothing yet" : is === "refused" ? "Nothing was refused" : "Nobody did this"}</Nothing>}
          {asked.hasNextPage && <div className={form.older}><Button working={asked.isFetchingNextPage} onClick={() => void asked.fetchNextPage()}>Older</Button></div>}
        </div>
      )}
    </Cards>
  );
  return (
    <>
      <Answer of={{ ...asked, data: asked.data?.pages.flatMap(({ rows }) => rows) }} waiting={page()}>{page}</Answer>
      {line !== undefined && <AuditDialog key={line} id={line} times={folded(asked.data?.pages.flatMap(({ rows }) => rows) ?? []).find(({ times }) => times.some(({ id }) => id === line))?.times ?? []} onSelect={(id) => step({ line: id })} onClose={() => step({ line: undefined })} />}
    </>
  );
}
