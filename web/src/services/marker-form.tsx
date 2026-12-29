import { useState } from "react";
import type { Marker } from "@server/api/markers.ts";
import { addMarkerFn, changeMarkerFn } from "@web/fns/sending.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { momentOf, written } from "@web/lib/moment.ts";
import { useScope } from "@web/lib/scope.ts";
import { Field, FormDialog, Select } from "../kit/index.ts";
import { MARKER } from "./marker.tsx";

const OFFERED = (["note", "migration", "campaign", "incident", "config", "release"] as const).map((value) => ({ value, label: MARKER[value].label }));

const WRITE = "Write it as now, 14:02 or 25 Dec 14:02.";

/** Adds a marker, or corrects this one. */
export default function MarkerForm({ marker, onClose }: { marker?: Marker & { id: string }; onClose: () => void }) {
  const { env } = useScope();
  const [add, change] = [useAct(addMarkerFn), useAct(changeMarkerFn)];
  const [title, setTitle] = useState(marker?.title ?? "");
  const [kind, setKind] = useState<Marker["kind"]>(marker?.kind ?? "note");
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
