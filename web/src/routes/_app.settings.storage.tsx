import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { editRetentionFn } from "../fns/retention.ts";
import { dataPageFn } from "../fns/settings.ts";
import { Amount, Answer, Block, Card, Chart, ChartGroup, Confirm, Hole, Measure, Select, Sheet, Tag, usePlan, Value, type ChartSeries } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { size } from "../lib/say.ts";
import { useDo } from "../settings/again.tsx";
import type { Data } from "../settings/data.ts";
import form from "../settings/form.module.css";
import { Choice } from "../settings/to-come.tsx";
import { counted } from "../settings/words.ts";

export const Route = createFileRoute("/_app/settings/storage")({ component: StoragePage });

function StoragePage() {
  const asked = useFn(dataPageFn, undefined, { refetchInterval: false });
  const page = (data?: Data) => <Sheet><Disk disk={data?.disk} /><Kept data={data} /></Sheet>;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

type Row = Data["kept"][number];
type Kind = Row["kind"];
/** In the order they are read, each with its colour in the drawing and in its row. */
const KINDS = [{ id: "traces", label: "Traces", tone: 1 }, { id: "logs", label: "Logs", tone: 6 }, { id: "metrics", label: "Metrics", tone: 8 }, { id: "summaries", label: "Totals", tone: 7 }] as const satisfies readonly (Pick<ChartSeries, "label" | "tone"> & { id: Kind })[];
const WHOLE = { id: "all", label: "All", tone: 1, sum: true, told: true } as const;
/** One over the other, the first of them on the ground. */
const DRAWN = [WHOLE, ...KINDS.toReversed()];
const LENGTHS = [7, 30, 90, 180, 400];
const PER = 1024;
/** Its steps are whole in the unit of the largest day. */
const unitOf = (values: readonly number[]) => PER ** Math.max(0, Math.floor(Math.log(Math.max(1, ...values)) / Math.log(PER)));
const TODAY = Math.floor(Date.now() / 86_400_000) * 86_400_000;
const A_MONTH: [number, number] = [TODAY - 30 * 86_400_000, TODAY + 86_400_000];

function Disk({ disk }: { disk: Data["disk"] | undefined }) {
  if (!disk) return <Block span={8} kind="database" title="Disk"><Measure /><ChartGroup period={A_MONTH} now={A_MONTH[1]}><Chart waiting title="By day" kind="count" height={240} series={DRAWN} /></ChartGroup></Block>;
  const { bytes, whenFull, size: room, days: { start, step, kinds } } = disk;
  const end = start + step * kinds.traces.length;
  const all = kinds.traces.map((_, nth) => KINDS.reduce((sum, { id }) => sum + kinds[id][nth]!, 0));
  const unit = unitOf(all);
  const drawn = (values: readonly number[]) => values.map((value) => value / unit);
  return (
    <Block span={8} kind="database" title="Disk" tag={whenFull > room && <Tag tone="warn">Too small</Tag>}>
      {/* On the first day nothing tells yet how much a day brings. */}
      <Measure value={`${size(bytes)} now`} label={whenFull > 0 && <strong><Amount>{`${size(whenFull)} when full`}</Amount></strong>} aside={<strong><Amount>{`${size(room - bytes)} available`}</Amount></strong>} />
      <ChartGroup period={[start, end]} now={end}>
        <Chart title="By day" kind="count" start={start} step={step} height={240} format={(value) => size(value * unit)} series={DRAWN.map((one) => ({ ...one, values: drawn(one.id === "all" ? all : kinds[one.id]) }))} />
      </ChartGroup>
    </Block>
  );
}

function Kept({ data }: { data: Data | undefined }) {
  const { kinds } = usePlan("storage", data && { kinds: data.kept.map(({ kind }) => kind) }, { kinds: KINDS.map(({ id }): Kind => id) });
  const edit = useDo(editRetentionFn);
  const [asks, setAsks] = useState<{ row: Row; name: string; days: number } | null>(null);
  const keep = (kind: Kind, days: number, done?: () => void) => edit.run({ project: data!.project, [kind]: days }, done);
  return (
    <Block span={4} kind="clock" title="Kept">
      <Card>
        {KINDS.filter(({ id }) => kinds.includes(id)).map(({ id, label, tone }) => {
          const row = data?.kept.find(({ kind }) => kind === id);
          if (!row) return <Value key={id} name={label} side={<Hole w={72} />} fill={{ tone }}><Choice /></Value>;
          const { days, byHand, bytes, bytesPerDay } = row;
          const whole = Math.max(bytes, bytesPerDay * days);
          // Longer changes nothing today. Shorter deletes, so it asks.
          const choose = (next: number) => (next < days ? setAsks({ row, name: label, days: next }) : keep(id, next));
          return (
            <Value key={id} name={label} side={bytesPerDay > 0 && `${size(bytesPerDay)} a day`} fill={{ value: bytes, of: whole, tone, now: `${size(bytes)} now`, whole: `${size(whole)} when full` }}>
              {byHand ? "Set on the database" : <Select hideLabel label={`${label} are kept for`} options={[...new Set([...LENGTHS, days])].toSorted((a, b) => a - b).map((n) => ({ value: String(n), label: counted(n, "day") }))} value={String(days)} onChange={(next) => choose(Number(next))} disabled={edit.working} />}
            </Value>
          );
        })}
      </Card>
      {!asks && edit.wrong && <p className={form.refused} role="alert">{edit.wrong}</p>}
      {asks && (
        <Confirm open onOpenChange={() => { setAsks(null); edit.reset(); }} title={`Keep ${asks.name.toLowerCase()} for ${counted(asks.days, "day")}?`} action="Delete the older ones" keep={`Keep ${counted(asks.row.days, "day")}`} working={edit.working} onConfirm={() => keep(asks.row.kind, asks.days, () => setAsks(null))}>
          {edit.wrong || "What is older is deleted within the hour. It cannot be undone."}
        </Confirm>
      )}
      {edit.again}
    </Block>
  );
}
