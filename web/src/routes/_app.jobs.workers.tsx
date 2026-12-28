import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { workerBoardFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { usePresent } from "@web/lib/scope.ts";
import { typed } from "@web/lib/words.ts";
import { WorkerQueues, WorkerRail, WorkersToday } from "../jobs/worker.tsx";
import { Workers } from "../jobs/workers.tsx";
import { Answer, Bar, Field, Split, Unmatched } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z.object({ q: typed, w: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/jobs/workers")({ validateSearch: search, staticData: { tools: ["live"] }, component: WorkersPage });
type Board = Awaited<ReturnType<typeof workerBoardFn>>;

function WorkersPage() {
  const { at: { q = "", w }, step, set } = useAddress(Route);
  const present = usePresent();
  const [text, type] = useTyped(q, "w");
  const slim = useSlim();
  const [open, setOpen] = useState(w !== undefined);
  const asked = useFn(workerBoardFn, present);
  const page = (board?: Board) => {
    const rows = board?.workers.filter(({ name }) => name.toLowerCase().includes(q.trim().toLowerCase()));
    const one = rows?.find(({ name }) => name === w) ?? rows?.[0];
    const now = board?.to ?? present.to;
    const none = rows !== undefined && !one;
    return (
      <Split label="This worker" open={open && one !== undefined} onClose={() => setOpen(false)} rail={none ? null : <WorkerRail key={one?.name} worker={one} now={now} />}>
        <Workers
          asked={asked}
          rows={rows}
          slots={board?.slots ?? null}
          selected={slim ? undefined : one?.name}
          onSelect={(name) => { set({ w: name }); setOpen(true); }}
          empty={<Unmatched text={q || undefined} onClear={() => step({ q: undefined })} />}
        >
          <Bar><Field label="Find a worker" hideLabel icon="search" type="search" placeholder="Find a worker" shortcut="/" value={text} onValueChange={(next: string) => type(next)} /></Bar>
        </Workers>
        {!none && <><WorkerQueues key={one?.name} name={one?.name} now={now} /><WorkersToday to={now} /></>}
      </Split>
    );
  };
  return <Answer of={asked} waiting={page()}>{(board) => (board.workers.length ? page(board) : <Nothing one="worker" part="run" kind="worker" calm="No worker has signed in yet" waiting={page()} />)}</Answer>;
}
