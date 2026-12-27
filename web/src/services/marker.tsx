import { useState } from "react";
import type { Marker } from "@server/api/markers.ts";
import { addMarkerFn, changeMarkerFn, removeMarkerFn } from "@web/fns/sending.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { momentOf, written } from "@web/lib/moment.ts";
import { at as when } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Block, Button, ButtonLink, Confirm, Field, FormDialog, Ident, Pairs, Select, type Kind } from "../kit/index.ts";

type MarkerKind = Marker["kind"];
export const MARKER: Record<MarkerKind, { label: string; kind: Kind }> = {
  deploy: { label: "Deployment", kind: "release" }, release: { label: "Release", kind: "release" }, migration: { label: "Migration", kind: "database" },
  campaign: { label: "Campaign", kind: "message" }, incident: { label: "Incident", kind: "alert" }, config: { label: "Setting", kind: "settings" }, note: { label: "Note", kind: "file" },
};
const OFFERED = (["note", "migration", "campaign", "incident", "config", "release"] as const).map((value) => ({ value, label: MARKER[value].label }));

const WRITE = "Write it as now, 14:02 or 25 Dec 14:02.";

export function AddMarker() {
  const [open, setOpen] = useState(false);
  return <><Button onClick={() => setOpen(true)}>Add a marker</Button>{open && <Form onClose={() => setOpen(false)} />}</>;
}
/** Adds a marker, or corrects this one. */
function Form({ marker, onClose }: { marker?: Marker & { id: string }; onClose: () => void }) {
  const { env } = useScope();
  const [add, change] = [useAct(addMarkerFn), useAct(changeMarkerFn)];
  const [title, setTitle] = useState(marker?.title ?? "");
  const [kind, setKind] = useState<MarkerKind>(marker?.kind ?? "note");
  const [was] = useState(() => ({ at: written(marker?.at ?? Date.now()), until: marker?.until ? written(marker.until) : "" }));
  const [at, setAt] = useState(was.at);
  const [until, setUntil] = useState(was.until);
  const [asked, setAsked] = useState(false);
  const [from, to] = [momentOf(at), momentOf(until)];
  const wrong = {
    title: title.trim() ? undefined : "Say what happened.",
    at: from === null ? WRITE : undefined,
    until: !until.trim() ? undefined : to === null ? WRITE : from !== null && to < from ? "It cannot end before it starts." : undefined,
  };
  const failed = add.error ?? change.error;
  const send = () => {
    setAsked(true);
    if (wrong.title || from === null || wrong.until) return;
    // The field holds no seconds: a moment nobody touched is left as it was.
    if (marker) change.mutate({ id: marker.id, title, kind, ...(at !== was.at && { at: from }), ...(until !== was.until && { until: to }) }, { onSuccess: onClose });
    else add.mutate({ title, kind, at: from, ...(to !== null && { until: to }), environment: env }, { onSuccess: onClose });
  };
  const kinds = OFFERED.some(({ value }) => value === kind) ? OFFERED : [...OFFERED, { value: kind, label: MARKER[kind].label }];
  return (
    <FormDialog kind={MARKER[kind].kind} title={marker ? "Edit this marker" : "Add a marker"} save={marker ? "Save" : "Add"} doing={{ working: add.isPending || change.isPending, wrong: failed ? errorText(failed) : undefined }} onSave={send} onClose={onClose}>
      <Field label="What happened" placeholder="Orders moved to the new table" value={title} onValueChange={(next: string) => setTitle(next)} error={asked ? wrong.title : undefined} />
      <Select label="Kind" options={kinds} value={kind} onChange={setKind} />
      <Field label="From" placeholder="now, 14:02 or 25 Dec 14:02" autoComplete="off" value={at} onValueChange={(next: string) => setAt(next)} onBlur={() => from !== null && setAt(written(from))} error={asked ? wrong.at : undefined} />
      <Field label="Until, if it lasted" placeholder="now, 14:02 or 25 Dec 14:02" autoComplete="off" value={until} onValueChange={(next: string) => setUntil(next)} onBlur={() => to !== null && setUntil(written(to))} error={asked ? wrong.until : undefined} />
    </FormDialog>
  );
}

export function MarkerRail({ marker, mayChange }: { marker: Marker & { id: string }; mayChange: boolean }) {
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const remove = useAct(removeMarkerFn);
  const { title, kind, at, until, by, detail, url, service, version, commit, branch } = marker;
  return (
    <Block kind={MARKER[kind].kind} title={title} actions={url && <ButtonLink kind="quiet" render={<a href={url} target="_blank" rel="noreferrer" />}>Open</ButtonLink>} footer={mayChange && <><Button onClick={() => setEditing(true)}>Edit</Button><Button kind="quiet" onClick={() => setAsking(true)}>Remove</Button></>}>
      {editing && <Form marker={marker} onClose={() => setEditing(false)} />}
      <Pairs rows={[["Kind", MARKER[kind].label], [until ? "From" : "At", when(at, "full")], until !== null && ["Until", when(until, "full")], by !== "" && ["By", by], detail !== "" && ["Detail", detail], service !== "" && ["Service", service], version !== "" && ["Version", <Ident key="version" as="release">{version}</Ident>], commit !== "" && ["Commit", <Ident key="commit">{commit}</Ident>], branch !== "" && ["Branch", <Ident key="branch">{branch}</Ident>]]} />
      <Confirm open={asking} onOpenChange={setAsking} title={`Remove "${title}"?`} action="Remove" keep="Keep it" working={remove.isPending} onConfirm={() => remove.mutate({ id: marker.id }, { onSuccess: () => setAsking(false) })}>{remove.error ? errorText(remove.error) : "Its line leaves every chart."}</Confirm>
    </Block>
  );
}
