import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { AuditLine } from "@server/api/audit-page.ts";
import { ZONE } from "../alerts/quiet.ts";
import { auditListFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, columnsOf, Field, Hole, MenuChoice, MenuLine, Noted, NothingYet, Select, Sheet, Table, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useAddress } from "../lib/address.ts";
import { lastOf } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { AuditDialog, KINDS } from "../settings/audit-dialog.tsx";
import { folded, type Lines } from "../settings/audit.ts";
import { Person } from "../settings/bits.tsx";
import { dayOf, hour } from "../settings/words.ts";
import { BarMenu, BarTools } from "../shell/bar.tsx";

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

const column = columnsOf<Lines>();
const COLUMNS = [
  column.accessor(({ line }) => hour(line.at), { id: "time", header: "Time", meta: { width: "82px", phone: "62px", quiet: true, waits: "word" } }),
  column.accessor(({ line }) => line.did, {
    id: "what", header: "What", meta: { width: "minmax(220px, 290fr)", phone: "minmax(0, 1fr)", waits: "name" },
    cell: ({ row: { original: { line: { did, result }, times } } }) => {
      const isSaid = result === "refused" && /refused/i.test(did);
      return <Noted late={isSaid} side={times.length > 1 && `${times.length} times`} soon={result !== "done" && !isSaid && (result === "refused" ? "Refused" : "Failed")}>{did}</Noted>;
    },
  }),
  column.accessor(({ line }) => line.to, { id: "to", header: "To", meta: { width: "minmax(150px, 450fr)", phone: "below", quiet: true, waits: "name" } }),
  column.accessor(({ line }) => line.who, { id: "who", header: "Who", meta: { width: "minmax(160px, 230fr)", phone: "46px", waits: "name" }, cell: ({ row: { original: { line: { by, who } } } }) => <Person name={who} kind={by === "person" ? undefined : KINDS[by]} /> }),
  column.accessor(({ line }) => line.where, { id: "where", header: "Where", meta: { width: "minmax(100px, 154fr)", phone: false, align: "end", quiet: true, waits: "word" } }),
];
const byDay = (rows: readonly AuditLine[]) => [...Map.groupBy(rows, ({ at }) => dayOf(at))].map(([day, lines]) => ({ day, n: lines.length, lines: folded(lines) }));

function AuditPage() {
  const { at: { is, who, days, line }, step } = useAddress(Route);
  const { live } = useScope();
  const [text, setText] = useState("");
  const wanted = useDeferredValue(text.trim());
  const now = useNow();
  const filter = { ...(is && { kind: is }), ...(who && { actor: who }), ...(days && { from: new Date(now).setHours(0, 0, 0, 0) - (days - 1) * DAY }), ...(wanted && { text: wanted }) };
  const asked = useInfiniteQuery({
    queryKey: ["audit", filter],
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam, signal }) => auditListFn({ data: { ...filter, before: pageParam, zone: ZONE }, signal }),
    getNextPageParam: ({ next }) => next ?? undefined,
    placeholderData: lastOf(["audit", filter]),
    // Older pages stay as they are; only someone at the top is waiting for what is new.
    refetchInterval: ({ state }) => (live && (state.data?.pages.length ?? 0) < 2 ? 10_000 : false),
  });
  const first = asked.data?.pages[0];
  const actors = first?.actors ?? [];
  const exported = new URLSearchParams({ format: "csv", ...Object.fromEntries(Object.entries(filter).map(([key, value]) => [key, String(value)])) });
  const people = [...(who && !actors.some(({ id }) => id === who) ? [{ id: who, name: first?.rows[0]?.who ?? "One person" }] : []), ...actors];
  const isNarrowed = Object.keys(filter).length > 0;
  // How many lines each day had, down to where nobody has scrolled yet.
  const plan = usePlan("audit", first && !isNarrowed ? { days: byDay(first.rows).map(({ lines }) => lines.length).slice(0, 12), older: asked.hasNextPage } : undefined, { days: [6, 6], older: false });
  const isPhone = useNarrow();
  const clear = () => { setText(""); step({ is: undefined, who: undefined, days: undefined }); };
  const choices = [
    { label: "What", options: [{ value: EVERY, label: "Everything" }, { value: "access", label: "Access" }, { value: "changes", label: "Changes" }, { value: "refused", label: first?.refused ? `Refused ${count(first.refused)}` : "Refused" }], value: is ?? EVERY, onChange: (next: string) => step({ is: (next || undefined) as Search["is"] }) },
    { label: "Who", options: [{ value: EVERY, label: "Anyone" }, ...people.map(({ id, name }) => ({ value: id, label: name }))], value: who ?? EVERY, onChange: (next: string) => step({ who: next || undefined }) },
    { label: "When", options: days && !TIMES.some(({ value }) => value === String(days)) ? [...TIMES, { value: String(days), label: `${days} days` }] : TIMES, value: String(days ?? EVERY), onChange: (next: string) => step({ days: next ? Number(next) : undefined }) },
  ];
  const page = (rows?: readonly AuditLine[]) => {
    const all = rows && byDay(rows);
    return (
      <Sheet>
        {(all ?? plan.days.map((n) => ({ day: "", n, lines: undefined }))).map(({ day, n, lines }, i, { length }) => {
          // The day where the last page stops has more than what is here: the server counted it.
          const isLast = i === length - 1;
          return (
            <Block key={day || i} kind="file" title={day || <Hole w={56} />} called={day || "What was done"} meta={lines && count((isLast && asked.data?.pages.at(-1)?.lastDay) || n)} ruled footer={isLast && (lines ? asked.hasNextPage && <Button working={asked.isFetchingNextPage} onClick={() => void asked.fetchNextPage()}>Older</Button> : plan.older && <Hole w={64} as="control" />)}>
              <Table label={`What was done, ${day || i}`} fit bare columns={COLUMNS} rows={lines} first={n} rowId={({ line: { id } }) => String(id)} onOpen={(id) => step({ line: Number(id) })} empty="Nothing" />
            </Block>
          );
        })}
        {all?.length === 0 && <Block kind="file" title="What was done"><NothingYet icon="file" action={isNarrowed && <Button onClick={clear}>Show all</Button>}>{!isNarrowed ? "Nothing yet" : wanted ? `Nothing matches "${wanted}"` : is === "refused" ? "Nothing was refused" : "Nobody did this"}</NothingYet></Block>}
      </Sheet>
    );
  };
  return (
    <>
      <BarTools>
        <Field label="Find an action, a person" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
        {isPhone ? <BarMenu>{choices.map((choice, i) => <Fragment key={choice.label}>{i > 0 && <MenuLine />}<MenuChoice {...choice} /></Fragment>)}</BarMenu> : choices.map((choice) => <Select key={choice.label} hideLabel {...choice} />)}
      </BarTools>
      <BarTools last><ButtonLink render={<a href={`/api/audit?${exported}`} download />}>Export</ButtonLink></BarTools>
      <Answer of={{ ...asked, data: asked.data?.pages.flatMap(({ rows }) => rows) }} waiting={page()}>{page}</Answer>
      {line !== undefined && <AuditDialog key={line} id={line} times={folded(asked.data?.pages.flatMap(({ rows }) => rows) ?? []).find(({ times }) => times.some(({ id }) => id === line))?.times ?? []} onSelect={(id) => step({ line: id })} onClose={() => step({ line: undefined })} />}
    </>
  );
}
