import { lazy, Suspense, useState } from "react";
import type { Marker } from "@server/api/markers.ts";
import { Button, type Kind } from "../kit/index.ts";

type MarkerKind = Marker["kind"];
export const MARKER: Record<MarkerKind, { label: string; kind: Kind }> = {
  deploy: { label: "Deployment", kind: "release" }, release: { label: "Release", kind: "release" }, migration: { label: "Migration", kind: "database" },
  campaign: { label: "Campaign", kind: "message" }, incident: { label: "Incident", kind: "alert" }, config: { label: "Setting", kind: "settings" }, note: { label: "Note", kind: "file" },
};
/** It comes once it is asked for. */
const Form = lazy(() => import("./marker-form.tsx"));
export function AddMarker() {
  const [open, setOpen] = useState(false);
  return <><Button onClick={() => setOpen(true)}>Add a marker</Button>{open && <Suspense><Form onClose={() => setOpen(false)} /></Suspense>}</>;
}
