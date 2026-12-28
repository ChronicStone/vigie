import { useDeferredValue, useState } from "react";
import { addLeaveOutFn, removeLeaveOutFn, tryLeaveOutFn } from "../fns/settings.ts";
import { Answer, Block, Button, Counts, Field, NothingYet, Select, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { useDo } from "./again.tsx";
import type { Data } from "./data.ts";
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

/** What the project chose not to keep. The count is here with no rule too: nobody loses events without a place that says so. */
export function LeftOut({ left }: { left: Data["leftOut"] | undefined }) {
  const { rules, total, since = null } = left ?? {};
  const { isAny } = usePlan("left out", left && { isAny: left.rules.length > 0 }, { isAny: false });
  const [opened, setOpened] = useState<string | null>(null);
  const [adds, setAdds] = useState(false);
  const remove = useDo(removeLeaveOutFn);
  const rule = rules?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); remove.reset(); };
  const gone = total ? <span title={since === null ? undefined : `Since ${inWords(since)}`}>{count(total)}</span> : undefined;
  const add = <Button onClick={() => setAdds(true)}>Leave something out</Button>;
  return (
    <Block kind="out" title="Left out" meta={gone} actions={isAny && add}>
      {isAny ? <Counts label="Left out" rows={rules?.map(({ id, name, kind, n }) => ({ id, name, code: true, kind: KINDS[kind].many, n: count(n), open: () => setOpened(id) }))} /> : <NothingYet icon="out" action={add}>Every event is kept</NothingYet>}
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
                  {names.length > 0 && <Counts fine label="Names" rows={names.map(({ name: found, n }) => ({ id: found, name: found, code: true, kind: count(n) }))} />}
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
