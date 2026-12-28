import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { editRetentionFn } from "../fns/retention.ts";
import { dataPageFn } from "../fns/settings.ts";
import { Answer, Block, ChartAfter, ChartGroup, Confirm, DiskSquares, Filled, Hole, Measure, Pad, Parts, Select, Setting, Sheet, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useNow } from "../lib/clock.ts";
import { size } from "../lib/say.ts";
import { useDo } from "../settings/again.tsx";
import type { Data } from "../settings/data.ts";
import form from "../settings/form.module.css";
import { counted } from "../settings/words.ts";

export const Route = createFileRoute("/_app/settings/storage")({ component: StoragePage });

function StoragePage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => (
    <>
      <Sheet beside><Parts><Kept disk={data?.disk} /></Parts><Parts><Disk disk={data?.disk} /></Parts></Sheet>
      <Sheet><Kinds data={data} /></Sheet>
    </>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

type Row = Data["kept"][number];
type Kind = Row["kind"];
/** Each in its colour, the same in the days and in its own block. */
const KINDS = { traces: { name: "Traces", tone: 1 }, logs: { name: "Logs", tone: 6 }, metrics: { name: "Metrics", tone: 8 }, summaries: { name: "Totals", tone: 7 } } as const;
const ORDER: Kind[] = ["traces", "logs", "metrics", "summaries"];
const LENGTHS = [7, 30, 90, 180, 400];

const ALL = { id: "all", label: "Kept", tone: 1, sum: true } as const;
/** On the ground what takes the most room. */
const PARTS = ORDER.toReversed().map((kind) => ({ id: kind, label: KINDS[kind].name, tone: KINDS[kind].tone }));
const DAY = 86_400_000;
const TWO_MONTHS: [number, number] = [Date.now() - 55 * DAY, Date.now()];
/** What each day left on the disk. */
function Kept({ disk }: { disk: Data["disk"] | undefined }) {
  const chart = { title: "Kept, by day", kind: "count", quiet: true, inset: true, height: 195 } as const;
  const { start = 0, step = DAY, kinds } = disk?.days ?? {};
  const all = kinds?.traces.map((_, day) => ORDER.reduce((sum, kind) => sum + kinds[kind][day]!, 0));
  const now = useNow();
  // Counted in the unit of the largest day, so that the lines of the axis stand on round numbers of it.
  const unit = 1024 ** Math.floor(Math.log(Math.max(1, ...(all ?? []))) / Math.log(1024));
  const inUnits = (values: readonly number[]) => values.map((bytes) => bytes / unit);
  return (
    <Block kind="database" title="Kept">
      <Measure main value={disk && size(disk.bytes)} label={disk && disk.whenFull > 0 ? `${size(Math.max(disk.whenFull, disk.bytes))} when full` : undefined} bad={disk && disk.whenFull > disk.bytes + disk.free} />
      <ChartGroup period={disk ? [start, now] : TWO_MONTHS} guessed={!disk} now={now}>
        {kinds ? <ChartAfter {...chart} start={start} step={step} format={(value) => size(value * unit)} formatTick={String} series={[{ ...ALL, values: inUnits(all!) }, ...PARTS.map((one) => ({ ...one, values: inUnits(kinds[one.id]) }))]} /> : <ChartAfter waiting {...chart} series={[ALL, ...PARTS]} />}
      </ChartGroup>
    </Block>
  );
}

function Disk({ disk }: { disk: Data["disk"] | undefined }) {
  if (!disk) return <Block kind="service" title="Disk"><Measure main /><DiskSquares /></Block>;
  const { bytes, free, total } = disk;
  const other = Math.max(0, total - free - bytes);
  return (
    <Block kind="service" title="Disk">
      <Measure main value={size(free)} label={`free of ${size(total)}`} />
      <DiskSquares own={{ name: "Vigie", part: bytes / total, says: size(bytes) }} other={{ name: "Other", part: other / total, says: size(other) }} />
    </Block>
  );
}

/** Each kind: what it takes, how far that is from full, and how long it is kept, which decides it. */
function Kinds({ data }: { data: Data | undefined }) {
  const { kinds } = usePlan("storage", data && { kinds: ORDER.filter((kind) => data.kept.some((one) => one.kind === kind)) }, { kinds: ORDER });
  const edit = useDo(editRetentionFn);
  const [asks, setAsks] = useState<{ row: Row; days: number } | null>(null);
  const keep = (kind: Kind, days: number, done?: () => void) => edit.run({ project: data!.project, [kind]: days }, done);
  // Longer changes nothing today. Shorter deletes, so it asks.
  const choose = (one: Row, days: number) => (days < one.days ? setAsks({ row: one, days }) : keep(one.kind, days));
  return (
    <>
      {kinds.map((kind) => {
        const { name, tone } = KINDS[kind];
        const one = data?.kept.find((row) => row.kind === kind);
        const full = one && Math.max(one.bytes, one.bytesPerDay * one.days);
        const brings = one ? one.bytesPerDay > 0 : undefined;
        return (
          <Block key={kind} span={3} mark={tone} title={name}>
            <Filled tone={tone} figure={one && size(one.bytes)} part={one && full ? one.bytes / full : undefined} aside={brings === undefined ? <Hole w={72} /> : brings && `${size(one!.bytesPerDay)} a day`} under={brings === undefined ? <Hole w={104} /> : brings && `${size(full!)} when full`} />
            <Setting quiet name="Kept for">{!one ? <Hole w={176} as="control" /> : one.byHand ? "Set on the database" : <Select hideLabel label={`${name} are kept for`} options={[...new Set([...LENGTHS, one.days])].toSorted((a, b) => a - b).map((days) => ({ value: String(days), label: counted(days, "day") }))} value={String(one.days)} onChange={(days) => choose(one, Number(days))} disabled={edit.working} />}</Setting>
          </Block>
        );
      })}
      {!asks && edit.wrong && <Pad><p className={form.refused} role="alert">{edit.wrong}</p></Pad>}
      {asks && (
        <Confirm open onOpenChange={() => { setAsks(null); edit.reset(); }} title={`Keep ${KINDS[asks.row.kind].name.toLowerCase()} for ${counted(asks.days, "day")}?`} action="Delete the older ones" keep={`Keep ${counted(asks.row.days, "day")}`} working={edit.working} onConfirm={() => keep(asks.row.kind, asks.days, () => setAsks(null))}>
          {edit.wrong || "What is older is deleted within the hour. It cannot be undone."}
        </Confirm>
      )}
      {edit.again}
    </>
  );
}
