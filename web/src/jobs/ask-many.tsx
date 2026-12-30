import { Fragment, useState, type ReactNode } from "react";
import type { Look, Standing } from "@server/api/bulk.ts";
import { bulkOneFn, bulkRunFn } from "@web/fns/tasks.ts";
import { errorText, ONCE_TOLD, useAct, useFn } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { Button, Dialog, Field, Measure, Meter } from "../kit/index.ts";
import type { Verb } from "../shell/act.tsx";
import css from "./list.module.css";
import { DOES } from "./many.tsx";

/** Why a run is not touched, for one and for several. */
const STANDS: Record<Standing, readonly [string, string]> = {
  running: ["runs already", "run already"],
  held: ["is blocked", "are blocked"],
  waiting: ["waits for its turn", "wait for their turn"],
  scheduled: ["is planned for later", "are planned for later"],
  failed: ["gave up", "gave up"],
  refused: ["was refused", "were refused"],
  done: ["went well since", "went well since"],
  skipped: ["had nothing to do", "had nothing to do"],
  cancelled: ["was cancelled", "were cancelled"],
  unknown: ["is not known any more", "are not known any more"],
};
const runsOf = (n: number) => say.times(n, "run");
const beOf = (n: number) => (n > 1 ? "are" : "is");
const listed = (parts: readonly ReactNode[]) => parts.map((part, i) => <Fragment key={i}>{i > 0 && (i === parts.length - 1 ? " and " : ", ")}{part}</Fragment>);
const NAMED = 4;

/** What will happen, and what will not, before anyone presses. */
function Says({ verb, look: { runs, kinds, planned, left, note } }: { verb: Verb; look: Look }) {
  const alone = left.reduce((sum, one) => sum + one.runs, 0);
  const others = kinds.slice(NAMED).reduce((sum, one) => sum + one.runs, 0);
  const parts = [...kinds.slice(0, NAMED).map(({ kind, runs: n }) => `${say.count(n)} of ${kind}`), ...(others ? [`${say.count(others)} of other queues`] : [])];
  return (
    <>
      {runs === 0 ? "Nothing to do. " : <><b>{kinds.length > 1 ? runsOf(runs) : `${runsOf(runs)} of ${kinds[0]!.kind}`}</b>{` ${DOES[verb].will}`}{kinds.length > 1 && <>{": "}{listed(parts)}</>}{". "}</>}
      {planned > 0 && `${planned === runs ? "All" : say.count(planned)} of them ${beOf(planned)} only planned for later. `}
      {alone > 0 && <>{`${say.count(alone)} ${beOf(alone)} left alone: `}{listed(left.map(({ why, runs: n }) => `${say.count(n)} ${STANDS[why][n > 1 ? 1 : 0]}`))}{". "}</>}
      {note}
    </>
  );
}

/** What was asked for many runs, said before it is done, then followed. */
export default function AskMany({ verb, look, onClose }: { verb: Verb; look: Look; onClose: (did: boolean) => void }) {
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [started, setStarted] = useState(false);
  const run = useAct(bulkRunFn, ONCE_TOLD);
  const title = `${DOES[verb].button}: ${runsOf(look.runs)}`;
  const start = () => {
    if (run.isPending) return;
    if (!reason.trim()) return setError("Say why");
    run.mutate({ id: look.id, reason: reason.trim() }, { onSuccess: () => setStarted(true), onError: (wrong) => setError(errorText(wrong)) });
  };
  if (started) return <Progress id={look.id} title={title} onClose={() => onClose(true)} onGoOn={start} working={run.isPending} />;
  // "Cancel" would read as cancelling the runs.
  const close = <Button kind="quiet" onClick={() => onClose(false)}>Close</Button>;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose(false)} kind="run" title={title} description={<Says verb={verb} look={look} />} actions={<>{close}{look.runs > 0 && <Button kind="primary" working={run.isPending} onClick={start}>{`${DOES[verb].button} ${say.count(look.runs)}`}</Button>}</>}>
      {look.runs > 0 && <Field label="Why" value={reason} error={error} onValueChange={(next: string) => { setReason(next); setError(undefined); }} onEnter={start} />}
    </Dialog>
  );
}

function Progress({ id, title, onClose, onGoOn, working }: { id: string; title: string; onClose: () => void; onGoOn: () => void; working: boolean }) {
  const { data } = useFn(bulkOneFn, { id }, { refetchInterval: ({ state }) => (state.data?.state === "done" ? false : 500) });
  const { all = 0, done = 0, failed = 0, skipped = 0, state, note } = data ?? {};
  const stopped = state === "stopped";
  const others = [failed && `${say.count(failed)} refused`, skipped && `${say.count(skipped)} gone`].filter(Boolean).join(", ");
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()} kind="run" title={title} description={failed || stopped ? note : undefined} actions={<><Button kind="quiet" onClick={onClose}>Close</Button>{stopped && <Button kind="primary" working={working} onClick={onGoOn}>Go on</Button>}</>}>
      <div className={css.done}><Measure value={say.count(done)} label={`of ${say.count(all)} done`} aside={others || undefined} /></div>
      <div className={css.progress}><Meter value={done + failed + skipped} of={all} bad={stopped} label={`${say.count(done + failed + skipped)} of ${say.count(all)}`} /></div>
    </Dialog>
  );
}
