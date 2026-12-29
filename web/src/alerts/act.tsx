import { useState } from "react";
import type { AlertPage } from "@server/api/alerts.ts";
import { judgeAlertFn, quietAlertFn, updateAlertFn, workIncidentFn } from "@web/fns/alerts.ts";
import { deleteAlertFn, pauseAlertFn, testAlertFn } from "@web/fns/reliability.ts";
import { useAct } from "@web/lib/api.ts";
import { clock } from "@web/lib/say.ts";
import { Button, copyText, Confirm, Dialog, Field, IconButton, Menu, MenuItem, MenuLine, refuse, toast } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";
import { useGo } from "../shell/go.tsx";
import { BarMenu } from "../shell/bar.tsx";
import { refused } from "../shell/refused.ts";
import { toOf } from "@web/lib/subject.ts";
import type { Watched } from "./watched.ts";

/** Everything a person does to an alert. The list and the page offer the same things. */
export function useAlertActs({ id, open }: { id: string; open: { id: number } | null }) {
  const pause = useAct(pauseAlertFn);
  const quiet = useAct(quietAlertFn);
  const work = useAct(workIncidentFn);
  const judge = useAct(judgeAlertFn);
  const test = useAct(testAlertFn);
  const update = useAct(updateAlertFn);
  const me = useShellData().data?.me.name;
  const told = { onError: refused };
  return {
    pausing: pause.isPending, quieting: quiet.isPending, taking: work.isPending, saving: update.isPending,
    pause: (paused: boolean) => pause.mutate({ id, paused }, told),
    quiet: (minutes: number) => quiet.mutate({ id, minutes }, told),
    take: () => open && me && work.mutate({ id: open.id, owner: me }, told),
    judge: (verdict: "right" | "expected") => judge.mutate({ id, verdict }, told),
    test: () => test.mutate({ id }, { onError: told.onError, onSuccess: ({ sent, results }) => {
      const failed = results.find(({ error }) => error);
      if (failed) refuse({ says: `${failed.name}: ${failed.error}` });
      else toast(sent ? "Test sent" : "Nobody to tell");
    } }),
    update,
  };
}
export type AlertActs = ReturnType<typeof useAlertActs>;

/** What is done to one now and then. `code`: on its own page, where it is in the bar and gives its code too. What a button beside it does already is not in it: `isQuietBeside`, and `opens`, what it watches, is null then. */
export function MoreActs({ alert, acts, code, opens, isQuietBeside = false }: { alert: AlertPage; acts: AlertActs; code?: () => string; opens: Watched | null; isQuietBeside?: boolean }) {
  const [asks, setAsks] = useState<"rename" | "delete" | null>(null);
  const go = useGo();
  const remove = useAct(deleteAlertFn);
  const last = alert.caught.at(-1);
  const items = (
    <>
      {alert.team && <><MenuItem disabled onSelect={() => {}}>{`Team ${alert.team}`}</MenuItem><MenuLine /></>}
      {opens && <><MenuItem onSelect={() => { const { to, search } = toOf(opens.of); go(to, search); }}>{opens.says}</MenuItem><MenuLine /></>}
      <MenuItem onSelect={acts.test}>Send a test</MenuItem>
      {code && <MenuItem onSelect={() => copyText(code())}>Copy as code</MenuItem>}
      <MenuLine />
      {alert.quietUntil ? <MenuItem onSelect={() => acts.quiet(0)}>{`Speak again now, not at ${clock(alert.quietUntil)}`}</MenuItem> : <>{!isQuietBeside && <MenuItem onSelect={() => acts.quiet(30)}>Quiet 30 min</MenuItem>}<MenuItem onSelect={() => acts.quiet(480)}>Quiet 8 h</MenuItem></>}
      {!alert.paused && <MenuItem onSelect={() => acts.pause(true)}>Pause</MenuItem>}
      {last && <><MenuLine /><MenuItem onSelect={() => acts.judge("right")}>It was right to fire</MenuItem><MenuItem onSelect={() => acts.judge("expected")}>It should not have fired</MenuItem></>}
      {!alert.inCode && !alert.address?.inCode && <><MenuLine /><MenuItem onSelect={() => setAsks("rename")}>Rename</MenuItem><MenuItem onSelect={() => setAsks("delete")}>Delete</MenuItem></>}
    </>
  );
  return (
    <>
      {code ? <BarMenu>{items}</BarMenu> : <Menu align="end" trigger={<IconButton icon="more" label="More" kind="quiet" />}>{items}</Menu>}
      {asks === "rename" && <Rename name={alert.name} working={acts.saving} onClose={() => setAsks(null)} onSave={(name) => acts.update.mutate({ id: alert.id, name }, { onSuccess: () => setAsks(null), onError: refused })} />}
      <Confirm open={asks === "delete"} onOpenChange={(open) => !open && setAsks(null)} title={`Delete "${alert.name}"?`} action="Delete" keep="Keep it" onConfirm={() => remove.mutate({ id: alert.id }, { onSuccess: () => go("/alerts"), onError: refused })}>
        {alert.caught.length ? "What it caught goes with it." : "It never fired."}
      </Confirm>
    </>
  );
}

export function Rename({ name, working, onClose, onSave }: { name: string; working?: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const [text, setText] = useState(name);
  const [error, setError] = useState<string>();
  const save = () => (working ? undefined : text.trim() ? onSave(text.trim()) : setError("Give it a name"));
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()} kind="bell" title="Rename" actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button kind="primary" working={working} onClick={save}>Save</Button></>}>
      <Field label="Name" value={text} error={error} maxLength={120} onValueChange={(next: string) => { setText(next); setError(undefined); }} onEnter={save} />
    </Dialog>
  );
}
