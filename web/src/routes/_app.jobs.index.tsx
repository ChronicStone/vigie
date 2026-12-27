import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { queueBoardFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { typed } from "@web/lib/words.ts";
import { Queues } from "../jobs/queues.tsx";
import { Answer, Unmatched } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { Nothing } from "../shell/nothing.tsx";

export const Route = createFileRoute("/_app/jobs/")({ validateSearch: z.object({ q: typed }), staticData: { tools: ["services", "period", "live"] }, component: QueuesPage });

function QueuesPage() {
  const { at: { q = "" }, step } = useAddress(Route);
  const wanted = q.trim().toLowerCase();
  return (
    <>
      <BarTools><Find what="Find a queue" q={q} /></BarTools>
      <Answer of={useScoped(queueBoardFn, {})} waiting={<Queues />}>
        {({ queues, now }) => {
          const found = queues.filter(({ id }) => id.toLowerCase().includes(wanted));
          if (found.length) return <Queues board={{ queues: found, now }} found={wanted !== ""} />;
          return wanted ? <Unmatched text={q} onClear={() => step({ q: undefined })} /> : <Nothing one="run" part="run" kind="queue" waiting={<Queues />} />;
        }}
      </Answer>
    </>
  );
}
