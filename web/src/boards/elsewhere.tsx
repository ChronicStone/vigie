import { useRef } from "react";
import { copyToEditFn, exportFn, importFn } from "@web/fns/boards.ts";
import { useAct } from "@web/lib/api.ts";
import { Button } from "../kit/index.ts";
import { useGo } from "../shell/go.tsx";
import { refused, sayRefused } from "../shell/refused.ts";

const failed = { onError: refused };

/** The dashboard as a file, named after it. */
export async function download(id: string, title: string) {
  try {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([await exportFn({ data: { id } })], { type: "application/json" }));
    link.download = `${title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "dashboard"}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  } catch (error) {
    sayRefused(error, () => download(id, title));
  }
}

export function Import() {
  const field = useRef<HTMLInputElement>(null);
  const read = useAct(importFn);
  const go = useGo();
  return (
    <>
      <Button working={read.isPending} onClick={() => field.current?.click()}>Import</Button>
      <input ref={field} type="file" accept="application/json,.json" hidden aria-label="A dashboard as a file" onChange={async (event) => {
        const [file] = event.target.files ?? [];
        event.target.value = "";
        if (file) read.mutate({ file: await file.text() }, { ...failed, onSuccess: ({ id }) => go(`/dashboards/${id}`) });
      }} />
    </>
  );
}

/** From code, or with Vigie: read here, and changed in a copy. */
export function CopyToEdit({ to }: { to: string }) {
  const copy = useAct(copyToEditFn);
  const go = useGo();
  return <Button working={copy.isPending} onClick={() => copy.mutate({ to }, { ...failed, onSuccess: ({ id }) => go(`/dashboards/${id}`, { edit: true }) })}>Copy to edit</Button>;
}
