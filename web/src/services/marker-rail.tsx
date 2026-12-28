import { useState } from "react";
import type { Marker } from "@server/api/markers.ts";
import { removeMarkerFn } from "@web/fns/sending.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { at as when } from "@web/lib/say.ts";
import { Block, Button, ButtonLink, Confirm, Ident, Pairs } from "../kit/index.ts";
import { MARKER } from "./marker.tsx";
import Form from "./marker-form.tsx";

export default function MarkerRail({ marker, mayChange }: { marker: Marker & { id: string }; mayChange: boolean }) {
  const [asking, setAsking] = useState(false);
  const [editing, setEditing] = useState(false);
  const remove = useAct(removeMarkerFn);
  const { title, kind, at, until, by, detail, url, service, version, commit, branch } = marker;
  return (
    <Block ruled kind={MARKER[kind].kind} title={title} actions={url && <ButtonLink render={<a href={url} target="_blank" rel="noreferrer" />}>Open</ButtonLink>} footer={mayChange && <><Button onClick={() => setEditing(true)}>Edit</Button><Button kind="quiet" onClick={() => setAsking(true)}>Remove</Button></>}>
      {editing && <Form marker={marker} onClose={() => setEditing(false)} />}
      <Pairs rows={[["Kind", MARKER[kind].label], [until ? "From" : "At", when(at, "full")], until !== null && ["Until", when(until, "full")], by !== "" && ["By", by], detail !== "" && ["Detail", detail], service !== "" && ["Service", service], version !== "" && ["Version", <Ident key="version" as="release">{version}</Ident>], commit !== "" && ["Commit", <Ident key="commit">{commit}</Ident>], branch !== "" && ["Branch", <Ident key="branch">{branch}</Ident>]]} />
      <Confirm open={asking} onOpenChange={setAsking} title={`Remove "${title}"?`} action="Remove" keep="Keep it" working={remove.isPending} onConfirm={() => remove.mutate({ id: marker.id }, { onSuccess: () => setAsking(false) })}>{remove.error ? errorText(remove.error) : "Its line leaves every chart."}</Confirm>
    </Block>
  );
}
