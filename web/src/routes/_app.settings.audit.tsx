import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useDeferredValue, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { AuditLine } from "@server/api/audit-page.ts";
import { auditListFn } from "../fns/settings.ts";
import { Answer, Bar, Block, Button, ButtonLink, Chip, Empty, EmptyToCome, Ends, Field, Hole, IconButton, Menu, MenuChoice, MenuItem, MenuLine, Parts, PixelIcon, Rows, Select, Tag, usePlan, type Column } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useAddress } from "../lib/address.ts";
import { lastOf } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { AuditDialog, KINDS } from "../settings/audit-dialog.tsx";
import { folded, type Lines } from "../settings/audit.ts";
import form from "../settings/form.module.css";
import { dayOf, hour, underDay } from "../settings/words.ts";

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

/** What was refused is named by what was wanted. */
const saysOf = ({ did, to }: AuditLine) => (did === "Was refused" ? { did: to, to: "" } : { did, to });
const COLUMNS: Column<Lines>[] = [
  { head: "Time", width: "64px", slim: "56px", cell: ({ line: { at } }) => <span className={`${form.mono} ${form.hour}`}>{hour(at)}</span> },
  { head: "What", width: "minmax(0, 1.2fr)", slim: "minmax(0, 1fr)", cell: ({ line, times }) => <span className={form.said}><span className={form.named}><b>{saysOf(line).did}</b>{times.length > 1 && <span>{`${times.length} times`}</span>}{line.result !== "done" && <Tag tone="quiet">{line.result === "refused" ? "Refused" : "Failed"}</Tag>}</span><small>{line.who}</small></span> },
  { head: "To", width: "minmax(0, 1fr)", slim: "under", cell: ({ line }) => <span className={form.lit} data-line="" title={saysOf(line).to}><Ends>{saysOf(line).to}</Ends></span> },
  { head: "Who", width: "minmax(0, 0.7fr)", slim: false, cell: ({ line: { by, who } }) => <span className={form.who}><PixelIcon kind={KINDS[by]} plain /><span className={form.lit}>{who}</span></span> },
  { head: "Where", width: "64px", mid: false, align: "end", cell: ({ line }) => <span className={form.place}>{line.where}</span> },
];

/** The lines of a day, beside its name. */
const Day = ({ says, under, children }: { says: React.ReactNode; under: React.ReactNode; children: React.ReactNode }) => <div className={form.day}><h2>{says}<small>{under}</small></h2><Block list title="What was done">{children}</Block></div>;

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
  const isNarrow = useNarrow();
  const file = `/api/audit?${new URLSearchParams({ format: "csv", ...Object.fromEntries(Object.entries(filter).map(([key, value]) => [key, String(value)])) })}`;
  const people = [...(who && !actors.some(({ id }) => id === who) ? [{ id: who, name: first?.rows[0]?.who ?? "One person" }] : []), ...actors];
  const byDay = (rows: readonly AuditLine[]) => [...Map.groupBy(rows, ({ at }) => dayOf(at))].map(([day, lines]) => ({ day, under: underDay(lines[0]!.at), lines: folded(lines) }));
  const choices = [
    { label: "What", options: [{ value: EVERY, label: "Everything" }, { value: "access", label: "Access" }, { value: "changes", label: "Changes" }, { value: "refused", label: first?.refused ? `Refused ${count(first.refused)}` : "Refused" }], value: is ?? EVERY, onChange: (next: string) => step({ is: (next || undefined) as Search["is"] }) },
    { label: "Who", options: [{ value: EVERY, label: "Anyone" }, ...people.map(({ id, name }) => ({ value: id, label: name }))], value: who ?? EVERY, onChange: (next: string) => step({ who: next || undefined }) },
    { label: "When", options: days && !TIMES.some(({ value }) => value === String(days)) ? [...TIMES, { value: String(days), label: `${days} days` }] : TIMES, value: String(days ?? EVERY), onChange: (next: string) => step({ days: next ? Number(next) : undefined }) },
  ];
  // How many lines each day had, down to where nobody has scrolled yet.
  const plan = usePlan("audit", first && !Object.keys(filter).length ? { days: byDay(first.rows).map(({ lines }) => lines.length).slice(0, 12) } : undefined, { days: [6, 6] });
  const row = { bare: true, size: "check", most: Infinity, columns: COLUMNS, rowId: ({ line: { id } }: Lines) => String(id) } as const;
  return (
    <Parts>
      <Bar end={isNarrow ? undefined : <ButtonLink render={<a href={file} download />}>Export</ButtonLink>}>
        <Field label="Find an action, a person" hideLabel icon="search" type="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
        {isNarrow ? (
          <Menu align="end" trigger={<IconButton icon="filter" label="Show only" />}>
            {choices.map((choice) => <Fragment key={choice.label}><MenuChoice {...choice} /><MenuLine /></Fragment>)}
            <MenuItem onSelect={() => location.assign(file)}>Export</MenuItem>
          </Menu>
        ) : choices.map((choice) => <Select key={choice.label} hideLabel {...choice} />)}
        {isNarrow && choices.filter(({ value }) => value !== EVERY).map(({ label, options, value, onChange }) => <Chip key={label} onRemove={() => onChange(EVERY)}>{options.find((option) => option.value === value)!.label}</Chip>)}
      </Bar>
      <Answer of={{ ...asked, data: asked.data?.pages.flatMap(({ rows }) => rows) }} waiting={<div className={form.days}>{plan.days.length ? plan.days.map((n, i) => <Day key={i} says={<Hole w={48} />} under={<Hole w={40} />}><Rows {...row} label="What was done" rows={undefined} waiting={n} /></Day>) : <EmptyToCome />}</div>}>
        {(rows) => (
          <div className={form.days}>
            {byDay(rows).map(({ day, under, lines }) => (
              <Day key={day} says={day} under={under}><Rows {...row} label={`What was done, ${day}`} rows={lines} open={({ line: { id } }) => () => step({ line: id })} /></Day>
            ))}
            {!rows.length && <Empty>{is === "refused" ? "Nothing was refused" : "Nobody did this"}</Empty>}
            {asked.hasNextPage && <div className={form.older}><Button working={asked.isFetchingNextPage} onClick={() => void asked.fetchNextPage()}>Older</Button></div>}
          </div>
        )}
      </Answer>
      {line !== undefined && <AuditDialog key={line} id={line} times={folded(asked.data?.pages.flatMap(({ rows }) => rows) ?? []).find(({ times }) => times.some(({ id }) => id === line))?.times ?? []} onSelect={(id) => step({ line: id })} onClose={() => step({ line: undefined })} />}
    </Parts>
  );
}
