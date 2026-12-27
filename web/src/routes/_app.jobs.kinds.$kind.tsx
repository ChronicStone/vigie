import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { queueFileFn, runTotalsFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Runs } from "../jobs/list.tsx";
import { isAlone, QueueAround, QueueHead } from "../jobs/queue.tsx";
import { runSearch } from "../jobs/search.ts";
import { Answer, Button } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/jobs/kinds/$kind")({ validateSearch: runSearch, staticData: { tools: ["period", "live"] }, component: QueuePage });

function QueuePage() {
  const { kind } = Route.useParams();
  const address = useAddress(Route);
  const slim = useSlim();
  const [isAround, setAround] = useState(false);
  const file = useScoped(queueFileFn, { kind });
  const totals = useScoped(runTotalsFn, { kind });
  const more = slim && !(file.data && isAlone(file.data)) && <Button onClick={() => setAround(true)}>Details</Button>;
  const runs = (all?: typeof totals.data) => <Runs {...address} totals={all} kind={kind} slots={file.data?.queue.slots} around={file.data && isAlone(file.data) ? null : <QueueAround kind={kind} file={file.data} />} isAround={isAround} onAround={setAround} />;
  return (
    <>
      <PageName>{kind}</PageName>
      <Answer of={file} waiting={<QueueHead kind={kind} more={more} />}>{(queue) => <QueueHead kind={kind} file={queue} more={more} />}</Answer>
      {(file.data || file.isPending) && <Answer of={totals} waiting={runs()}>{runs}</Answer>}
    </>
  );
}
