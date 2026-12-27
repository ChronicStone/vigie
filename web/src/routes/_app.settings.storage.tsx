import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { editRetentionFn } from "../fns/retention.ts";
import { dataPageFn } from "../fns/settings.ts";
import { Answer, Card, Confirm, Hole, Part, Parts, Rows, Select, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { size } from "../lib/say.ts";
import { useDo } from "../settings/again.tsx";
import type { Data } from "../settings/data.ts";
import form from "../settings/form.module.css";
import css from "../settings/storage.module.css";
import { counted } from "../settings/words.ts";

export const Route = createFileRoute("/_app/settings/storage")({ component: StoragePage });

function StoragePage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => <Parts><Disk data={data} /><Kept data={data} /></Parts>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

type Row = Data["kept"][number];
const NAMES: Record<Row["kind"], string> = { traces: "Traces", logs: "Logs", metrics: "Metrics", summaries: "Totals" };
const ORDER: Row["kind"][] = ["traces", "logs", "metrics", "summaries"];
const inOrder = (kept: Data["kept"]) => kept.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind));
const LENGTHS = [7, 30, 90, 180, 400];

function Disk({ data }: { data: Data | undefined }) {
  const { disk, kept = [] } = data ?? {};
  // On the first day nothing tells yet how much a day brings: the bar is then what there is.
  const full = disk ? Math.max(disk.whenFull, disk.bytes, 1) : 1;
  const isShort = disk && disk.whenFull > disk.size;
  return (
    <Part title="Disk">
      <Card>
        <div className={css.disk}>
          <p><b>{disk ? size(disk.bytes) : <Hole w={72} as="figure" />}</b> now<span className={isShort ? form.bad : undefined}>{disk ? `${disk.whenFull ? `${size(disk.whenFull)} when full, ` : ""}of ${size(disk.size)}` : <Hole w={176} />}</span></p>
          <div className={css.bar} aria-hidden="true">{inOrder(kept).filter((one) => one.bytes > 0).map((one) => <i key={one.kind} data-kind={one.kind} style={{ width: `${(one.bytes / full) * 100}%` }} />)}</div>
        </div>
      </Card>
    </Part>
  );
}

/** A kind is known before what there is of it. */
type Line = Row | { kind: Row["kind"]; days?: undefined };

function Kept({ data }: { data: Data | undefined }) {
  const { kinds } = usePlan("storage", data && { kinds: inOrder(data.kept).map(({ kind }) => kind) }, { kinds: ORDER });
  const edit = useDo(editRetentionFn);
  const [asks, setAsks] = useState<{ row: Row; days: number } | null>(null);
  const keep = (kind: Row["kind"], days: number, done?: () => void) => edit.run({ project: data!.project, [kind]: days }, done);
  // Longer changes nothing today. Shorter deletes, so it asks.
  const choose = (one: Row, days: number) => (days < one.days ? setAsks({ row: one, days }) : keep(one.kind, days));
  const columns: Column<Line>[] = [
    { head: "What", width: "minmax(0, 1fr)", cell: ({ kind }) => <span className={css.what}><i data-kind={kind} aria-hidden="true" />{NAMES[kind]}</span> },
    { head: "For", width: "180px", mid: "148px", slim: "116px", cell: (one) => (one.days === undefined ? <Hole w={64} /> : one.byHand ? "Set on the database" : <Select quiet hideLabel label={`${NAMES[one.kind]} are kept for`} options={[...new Set([...LENGTHS, one.days])].toSorted((a, b) => a - b).map((days) => ({ value: String(days), label: counted(days, "day") }))} value={String(one.days)} onChange={(days) => choose(one, Number(days))} disabled={edit.working} />) },
    { head: "A day", width: "130px", mid: "88px", slim: false, align: "end", cell: (one) => (one.days === undefined ? <Hole w={48} /> : one.bytesPerDay > 0 && size(one.bytesPerDay)) },
    { head: "Now", width: "130px", mid: "88px", slim: false, align: "end", cell: (one) => (one.days === undefined ? <Hole w={48} /> : size(one.bytes)) },
    { head: "When full", width: "130px", mid: "88px", slim: "76px", align: "end", cell: (one) => (one.days === undefined ? <Hole w={56} /> : one.bytesPerDay > 0 && <b className={form.strong}>{size(Math.max(one.bytes, one.bytesPerDay * one.days))}</b>) },
  ];
  return (
    <Part title="Kept">
      <Rows label="How long each kind is kept" columns={columns} rows={data ? inOrder(data.kept) : kinds.map((kind) => ({ kind }))} rowId={({ kind }) => kind} />
      {!asks && edit.wrong && <p className={form.refused} role="alert">{edit.wrong}</p>}
      {asks && (
        <Confirm open onOpenChange={() => { setAsks(null); edit.reset(); }} title={`Keep ${NAMES[asks.row.kind].toLowerCase()} for ${counted(asks.days, "day")}?`} action="Delete the older ones" keep={`Keep ${counted(asks.row.days, "day")}`} working={edit.working} onConfirm={() => keep(asks.row.kind, asks.days, () => setAsks(null))}>
          {edit.wrong || "What is older is deleted within the hour. It cannot be undone."}
        </Confirm>
      )}
      {edit.again}
    </Part>
  );
}
