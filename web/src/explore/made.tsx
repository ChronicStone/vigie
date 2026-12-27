import { useMemo, useState } from "react";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { changeMetricFn, dropMetricFn, madeMetricsFn } from "@web/fns/explore-page.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { Figure, useDrawn } from "../question/drawn.tsx";
import { times } from "@web/lib/say.ts";
import { Block, Button, type Columns, columnsOf, Confirm, Dialog, Field, FormDialog, IconButton, Menu, MenuItem, Table, Tag, toast } from "../kit/index.ts";
import css from "./explore.module.css";
import type { Asking } from "./search.ts";

type Made = Awaited<ReturnType<typeof madeMetricsFn>>[number];

const column = columnsOf<Made>();
const COLUMNS: Columns<Made> = [
  column.accessor("label", { header: "Metric", cell: ({ row: { original: { label, description } } }) => <span title={description ?? undefined}>{label}</span>, meta: { width: "minmax(0, 1fr)" } }),
  column.accessor("by", { header: "Owner", cell: ({ row: { original: { by, twin } } }) => (twin ? <Tag tone="quiet">In code</Tag> : <>{by}</>), meta: { width: "minmax(72px, 30%)", align: "end", phone: "minmax(72px, 30%)" } }),
];
/** The metrics that people made here, and what the code says of the same ones since. */
export function Metrics({ onAsk }: { onAsk: (next: Asking) => void }) {
  const all = useFn(madeMetricsFn, undefined, { refetchInterval: false }).data ?? [];
  const [open, setOpen] = useState<{ what: "change" | "code" | "delete"; metric: Made } | null>(null);
  if (!all.length) return null;
  const close = () => setOpen(null);
  const take = (id: string) => { const { measure } = JSON.parse(all.find((one) => one.id === id)!.ask) as AskJson; onAsk({ ask: { from: id, measure } }); };
  return (
    <Block kind="chart" title="Metrics" meta={String(all.length)}>
      <Table label="Metrics" fit bare columns={COLUMNS} rows={all} rowId={({ id }) => id} onOpen={take} empty={null} actions={(metric) => (
        <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More on ${metric.label}`} />}>
          {metric.twin && <MenuItem onSelect={() => setOpen({ what: "code", metric })}>Use the one in code</MenuItem>}
          <MenuItem onSelect={() => setOpen({ what: "change", metric })}>Rename</MenuItem>
          <MenuItem onSelect={() => setOpen({ what: "delete", metric })}>Delete</MenuItem>
        </Menu>
      )} />
      {open?.what === "change" && <Change metric={open.metric} onClose={close} />}
      {open?.what === "code" && <InCode metric={open.metric} onClose={close} />}
      {open?.what === "delete" && <Delete metric={open.metric} onClose={close} />}
    </Block>
  );
}

function Change({ metric, onClose }: { metric: Made; onClose: () => void }) {
  const [label, setLabel] = useState(metric.label);
  const [description, setDescription] = useState(metric.description ?? "");
  const [tried, setTried] = useState(false);
  const { mutate, isPending, error } = useAct(changeMetricFn);
  const save = () => { if (!label.trim()) return setTried(true); mutate({ id: metric.id, label, description }, { onSuccess: onClose }); };
  return (
    <FormDialog title="Rename" kind="chart" doing={{ working: isPending, wrong: error ? errorText(error) : undefined }} onSave={save} onClose={onClose}>
      <Field label="Name" value={label} error={tried && !label.trim() ? "Give it a name" : undefined} onValueChange={(next: string) => setLabel(next)} />
      <Field label="Description" value={description} onValueChange={(next: string) => setDescription(next)} />
    </FormDialog>
  );
}

/** Both, over the same hours: whoever chooses sees whether they agree. */
function InCode({ metric, onClose }: { metric: Made; onClose: () => void }) {
  const drop = useAct(dropMetricFn);
  const { twin } = metric;
  if (!twin) return null;
  return (
    <Dialog open onOpenChange={(on) => !on && onClose()} kind="chart" title={metric.label} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={drop.isPending} onClick={() => drop.mutate({ id: metric.id, use: "code" }, { onSuccess: onClose, onError: (error) => toast(errorText(error)) })}>Use the one in code</Button></>}>
      <div className={css.both}>
        <One name="Made on screen" ask={JSON.parse(metric.ask) as AskJson} />
        <One name={twin.at ? `In code, ${twin.at}` : "In code"} ask={JSON.parse(twin.ask) as AskJson} />
      </div>
    </Dialog>
  );
}
function One({ name, ask }: { name: string; ask: AskJson }) {
  const tile = useMemo((): Tile => ({ id: "one", title: name, as: "number", ask }), [name, ask]);
  return <div><Figure name={name} drawn={useDrawn(tile).data} /></div>;
}

function Delete({ metric, onClose }: { metric: Made; onClose: () => void }) {
  const drop = useAct(dropMetricFn);
  return <Confirm open onOpenChange={(on) => !on && onClose()} title={`Delete ${metric.label}?`} action="Delete metric" keep="Keep it" working={drop.isPending} onConfirm={() => drop.mutate({ id: metric.id }, { onSuccess: onClose, onError: (error) => toast(errorText(error)) })}>{metric.charts ? `${times(metric.charts, "chart keeps", "charts keep")} the same line.` : "No chart shows it."}</Confirm>;
}
