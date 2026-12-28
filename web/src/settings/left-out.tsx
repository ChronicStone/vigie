import { useDeferredValue, useState } from "react";
import { addLeaveOutFn, removeLeaveOutFn, tryLeaveOutFn } from "../fns/settings.ts";
import { Answer, Block, Button, Empty, EmptyToCome, Field, Hole, Rows, Select, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { useDo } from "./again.tsx";
import type { Data } from "./data.ts";
import form from "./form.module.css";
import { Facts, FormDialog, ReadDialog } from "./form.tsx";
import css from "./privacy.module.css";
import { TriedToCome } from "./hidden.tsx";
import { inWords, moment } from "./words.ts";

type Row = Data["leftOut"]["rules"][number];
type Kind = Row["kind"];
const KINDS: Record<Kind, { many: string; field: string; like: string }> = {
  request: { many: "Requests", field: "Route", like: "GET /health" },
  line: { many: "Log lines", field: "Text of the line", like: "Cache hit *" },
  span: { many: "Steps", field: "Name of the step", like: "redis.*" },
  metric: { many: "Metrics", field: "Name of the metric", like: "nodejs.gc.*" },
};
const CHOICES = (Object.keys(KINDS) as Kind[]).map((value) => ({ value, label: KINDS[value].many }));
const PARTS = [{ value: "0", label: "Only what failed" }, { value: "1", label: "1%, and what failed" }, { value: "10", label: "10%, and what failed" }, { value: "50", label: "Half, and what failed" }];
const keptOf = ({ kind, keep }: Pick<Row, "kind" | "keep">) => (kind === "metric" ? "None" : keep ? `${keep}%, and what failed` : "Only what failed");

const COLUMNS: Column<Row>[] = [
  { head: "Name", width: "minmax(0, 1fr)", cell: ({ name }) => <span className={css.code}>{name}</span> },
  { head: "What", width: "minmax(0, 0.74fr)", slim: "80px", cell: ({ kind }) => KINDS[kind].many },
  { head: "Left out", width: "88px", slim: "64px", align: "end", cell: ({ n }) => <span className={form.lit}>{count(n)}</span> },
];

/** What the project chose not to keep. The count is here with no rule too: nobody loses events without a place that says so. */
export function LeftOut({ left }: { left: Data["leftOut"] | undefined }) {
  const { rules, total, since = null } = left ?? {};
  const plan = usePlan("left out", left && { n: left.rules.length, says: !left.rules.length && left.total > 0 && left.since !== null }, { n: 0, says: false });
  const [opened, setOpened] = useState<string | null>(null);
  const [adds, setAdds] = useState(false);
  const remove = useDo(removeLeaveOutFn);
  const rule = rules?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); remove.reset(); };
  // Each rule says its own; without any, what went before still has a place that says so.
  const gone = total && !rules?.length && since !== null ? `${count(total)} left out since ${inWords(since)}` : undefined;
  return (
    <Block kind="out" title="Left out" meta={!left && plan.says ? <Hole w={184} /> : gone} actions={<Button onClick={() => setAdds(true)}>Leave something out</Button>}>
      {(rules?.length ?? plan.n) ? <Rows bare size="check" waiting={plan.n} label="What is left out" columns={COLUMNS} rows={rules} rowId={({ id }) => id} open={({ id }) => () => setOpened(id)} /> : !rules ? <EmptyToCome /> : <Empty>Every event is kept</Empty>}
      {adds && <LeaveOut onClose={() => setAdds(false)} />}
      {rule && (
        <ReadDialog title={rule.name} onClose={close} wrong={remove.wrong} actions={<><Button working={remove.working} onClick={() => remove.run({ id: rule.id }, close)}>Keep them again</Button><Button kind="primary" onClick={close}>Done</Button></>}>
          <Facts rows={[["What", KINDS[rule.kind].many], ["Kept", keptOf(rule)], ["Left out", count(rule.n)], ["Last one", rule.last === null ? "None yet" : moment(rule.last)]]} />
        </ReadDialog>
      )}
      {remove.again}
    </Block>
  );
}

/** Tried on the last day while it is written. */
function LeaveOut({ onClose }: { onClose: () => void }) {
  const { env } = useScope();
  const [kind, setKind] = useState<Kind>("request");
  const [name, setName] = useState("");
  const [part, setPart] = useState("0");
  const [checked, setChecked] = useState(false);
  const add = useDo(addLeaveOutFn);
  const keep = kind === "metric" ? 0 : Number(part);
  const written = useDeferredValue(name.trim());
  const tried = useFn(tryLeaveOutFn, { env, rule: { kind, name: written, keep } }, { refetchInterval: false, enabled: written !== "" });
  const send = () => { setChecked(true); if (name.trim()) add.run({ kind, name: name.trim(), keep }, onClose); };
  const { many, field, like } = KINDS[kind];
  const what = many.toLowerCase();
  return (
    <>
      <FormDialog title="Leave something out" save="Leave them out" working={add.working} wrong={add.wrong} onSave={send} onClose={onClose}>
        <Select label="What" options={CHOICES} value={kind} onChange={setKind} />
        <Field label={field} mono placeholder={like} autoFocus autoComplete="off" spellCheck={false} value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? "Fill this in" : (tried.data?.problem ?? undefined)} />
        {kind !== "metric" && <Select label="Keep" options={PARTS} value={part} onChange={setPart} />}
        {written && !tried.data?.problem && (
          <div className={css.tried}>
            <Answer of={tried} waiting={<TriedToCome />}>
              {({ all, goes, failed, under, names }) => (
                <>
                  <p>{all ? <><b>{count(goes)}</b> of the {count(all)} {what} of the last day would go{failed > 0 && <>. <b>{count(failed)}</b> failed, and stay</>}{under > 0 && <>. Already decided for <b>{count(under)}</b></>}</> : `No ${what} in the last day to try it on`}</p>
                  {names.map(({ name: found, n }) => <div key={found} className={css.line}><code>{found}</code><span>{count(n)}</span></div>)}
                  {kind === "request" && goes > 0 && <p>Vigie counts what it keeps: there will be fewer requests, and a higher share of failures.</p>}
                </>
              )}
            </Answer>
          </div>
        )}
      </FormDialog>
      {add.again}
    </>
  );
}
