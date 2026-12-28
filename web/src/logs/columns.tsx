import { useState } from "react";
import type { EventTable } from "@server/api/events.ts";
import { keepEventColumnsFn } from "@web/fns/events.ts";
import { useAct } from "@web/lib/api.ts";
import { Button, Dialog, Field, Ticks } from "../kit/index.ts";
import { refused } from "../shell/refused.ts";

/** Which fields stand beside each line: for whoever looks, or for everyone here. Every field that arrived is in the list, with a real value. */
export function ColumnsButton({ of, kind, columns, onChange }: { of: EventTable; kind: string; columns: readonly string[]; /** undefined: back to those Vigie or someone here chose. */ onChange: (columns: readonly string[] | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [most, setMost] = useState(MANY);
  const keep = useAct(keepEventColumnsFn);
  const wanted = text.trim().toLowerCase();
  const found = of.fields.filter(({ field }) => !HERE.has(field) && (!wanted || field.toLowerCase().includes(wanted)));
  const shown = wanted ? found : [...columns.flatMap((field) => found.find((one) => one.field === field) ?? []), ...found.filter(({ field }) => !columns.includes(field))];
  const forAll = (list: readonly string[]) => keep.mutate({ kind, columns: [...list] }, { onSuccess: () => { onChange(undefined); setOpen(false); }, onError: refused });
  const press = (field: string) => onChange(columns.includes(field) ? columns.filter((one) => one !== field) : [...columns, field]);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Columns</Button>
      <Dialog open={open} onOpenChange={setOpen} kind="boards" title="Columns" actions={<>{of.by === "everyone" && <Button kind="quiet" onClick={() => forAll([])}>Reset</Button>}<Button working={keep.isPending} onClick={() => forAll(columns)}>Keep for everyone</Button><Button kind="primary" onClick={() => setOpen(false)}>Done</Button></>}>
        <Field label="Find a field" hideLabel icon="search" placeholder="Find" value={text} onValueChange={(next: string) => setText(next)} />
        <Ticks title="Fields" on={columns} onPress={press} more={Math.max(0, shown.length - most)} onMore={() => setMost(most + MANY)} rows={shown.slice(0, most).map(({ field, example }) => ({ id: field, name: field, figure: example.length > LONG ? `${example.slice(0, LONG)}…` : example }))} />
      </Dialog>
    </>
  );
}
/** Each line has them already. */
const HERE = new Set(["level", "service", "status", "durationMs", "duration"]);
/** As many as a hand looks through: the others are found by their name. */
const MANY = 40;
const LONG = 28;
