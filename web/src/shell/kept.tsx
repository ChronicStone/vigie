import { useState } from "react";
import { addSavedViewFn, dropSavedViewFn, savedViewsFn } from "@web/fns/explore.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { Button, Dialog, Field, IconButton, Menu, MenuItem, MenuLine, type Kind } from "../kit/index.ts";
import { refused } from "./refused.ts";

/** Searches of one list kept under a name, by this team or written in its code. It stands at the end of the list's tool bar. */
export function KeptSearches({ scope, kind, now, read, onPick }: { scope: "logs" | "issues" | "traces"; kind: Kind; /** What is asked now, as it is kept. Empty: nothing to keep. */ now: string; /** A kept one, written as `now` is. */ read: (filter: string) => string; onPick: (kept: string) => void }) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const saved = useFn(savedViewsFn, { scope }, { staleTime: 60_000, refetchInterval: false });
  const save = useAct(addSavedViewFn);
  const drop = useAct(dropSavedViewFn);
  const same = saved.data?.find((one) => read(one.filter) === now);
  const show = (open: boolean) => { setNaming(open); setName(""); setError(undefined); };
  const keep = () => {
    if (!name.trim()) return setError("Give it a name");
    save.mutate({ name: name.trim(), scope, filter: now }, { onSuccess: () => show(false), onError: (failed) => setError(errorText(failed)) });
  };
  if (!now && !saved.data?.length) return null;
  return (
    <>
      <Menu align="end" trigger={<IconButton icon="more" label="Saved searches" />}>
        {saved.data?.map((one) => <MenuItem key={one.id} onSelect={() => onPick(read(one.filter))}>{one.name}</MenuItem>)}
        {now && saved.data?.length && !same?.id.startsWith("code:") ? <MenuLine /> : null}
        {same ? !same.id.startsWith("code:") && <MenuItem onSelect={() => drop.mutate({ id: same.id }, { onError: refused })}>Remove "{same.name}"</MenuItem> : now && <MenuItem onSelect={() => show(true)}>Save this search</MenuItem>}
      </Menu>
      <Dialog open={naming} onOpenChange={show} kind={kind} title="Save this search" actions={<><Button kind="quiet" onClick={() => show(false)}>Cancel</Button><Button kind="primary" working={save.isPending} onClick={keep}>Save</Button></>}>
        <Field label="Name" value={name} error={error} onValueChange={(next: string) => { setName(next); setError(undefined); }} onKeyDown={(event) => { if (event.key === "Enter") keep(); }} />
      </Dialog>
    </>
  );
}
