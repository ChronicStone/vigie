import { useState } from "react";
import { taskActionFn, taskActionsInfoFn } from "@web/fns/tasks.ts";
import { errorText, ONCE_TOLD, useAct, useFn } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { canPress } from "../../../sdk/press.ts";
import { Button, Dialog, Field, type ButtonKind } from "../kit/index.ts";

export type Verb = "requeue" | "cancel" | "ignore" | "run-now";

type On = { /** Which job it is a run of, as its app names it. */ job: string; /** Where the run stands. */ stands: string };
/**
 * Runs belong to the app: Vigie asks the app to act, or its outbox when that allows it. Without either there is no button at
 * all, and an outbox has one only for what it can do to a run that stands there.
 */
function useActs() {
  const { env } = useScope();
  const { data, isError } = useFn(taskActionsInfoFn, { env }, { staleTime: 60_000, refetchInterval: false });
  // It is one app, in one environment of one project. The same id elsewhere is another run.
  const api = Boolean(data?.enabled) && env === data?.environment;
  const presses = data?.presses ?? [];
  const may = (verb: Verb, { job, stands }: On) => {
    const own = presses.findLast(({ kinds }) => kinds.includes(job));
    return own ? canPress(own.can, verb, stands) : api;
  };
  return { any: api || presses.length > 0, may, /** What the app allows is known. Not to be told is a no. */ told: data !== undefined || isError };
}
export const useCanAct = () => useActs().any;
/** Those of these that can be asked, once that is known. Where nothing can, that is known before the run is. */
export function useMay(verbs: Verb[], on: On | undefined) {
  const { any, may, told } = useActs();
  if (!told) return undefined;
  return on ? verbs.filter((verb) => may(verb, on)) : any ? undefined : [];
}

/** The app writes down why, so the question comes before the action. It says the word that was pressed. */
export function RunButton({ id, about, verb, on, again, kind, children }: { id: string; about: string; verb: Verb; on: On; /** It went through, and is wanted once more. */ again?: boolean; kind?: ButtonKind; children: string }) {
  const [open, setOpen] = useState(false);
  const { may } = useActs();
  if (!may(verb, on)) return null;
  return (
    <>
      <Button kind={kind} onClick={() => setOpen(true)}>{children}</Button>
      {open && <RunWhy id={id} about={about} says={children} verb={verb} again={again} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Asks why, then asks the app. */
export function RunWhy({ id, about, says, verb, again, onClose }: { id: string; about: string; says: string; verb: Verb; again?: boolean; onClose: () => void }) {
  const { env } = useScope();
  const act = useAct(taskActionFn, ONCE_TOLD);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  /** They read what is not usual about this one, so the next press is their yes to it. */
  const [sure, setSure] = useState(false);
  const save = () => {
    if (!reason.trim()) return setError("Say why");
    act.mutate({ id, env, action: verb, reason: reason.trim(), again, sure }, {
      onSuccess: (did) => { if (did.ok) return onClose(); setSure(true); setError(`${did.ask} Press again to do it.`); },
      onError: (failed) => setError(errorText(failed)),
    });
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()} kind="run" title={`${says}: ${about}`} actions={<><Button kind="quiet" onClick={onClose}>Close</Button><Button kind="primary" working={act.isPending} onClick={save}>{says}</Button></>}>
      <Field label="Why" value={reason} error={error} onValueChange={(next: string) => { setReason(next); setError(undefined); }} onKeyDown={(event) => event.key === "Enter" && save()} />
    </Dialog>
  );
}
