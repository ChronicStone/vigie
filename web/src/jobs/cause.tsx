import type { Cause } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Code, Hole, Ident, Line, Lines, Measure, Stack, StepArea, Tag } from "../kit/index.ts";
import { useCanAct } from "../shell/act.tsx";
import { ManyButtons } from "./many.tsx";
import { endedAt } from "./words.ts";

/** "receipts.email MAILBOX_FULL" is MAILBOX_FULL. */
export const codeOf = (cause: string) => cause.slice(cause.indexOf(" ") + 1);

const FEW = 8;
/** One thing that went wrong: how often, whether it would work now, and the runs it stopped. Without it, the same blocks wait. */
export function CauseRail({ cause, kind, q, onAll }: { cause?: Cause; kind?: string; q?: string; onAll?: () => void }) {
  // Looking for a name shows some of them, and this would run all of them.
  const again = useCanAct() && !q;
  const asked = useScoped(runListFn, { state: "failed", ...(kind && { kind }), ...(q && { q }), cause: cause?.id ?? "" }, { enabled: cause !== undefined });
  const rows = asked.data?.rows.filter((run) => run.cause === cause?.id);
  return (
    <>
      <Block
        kind="issue"
        tone={cause?.verdict.still && "bad"}
        title={cause ? <Ident>{codeOf(cause.id)}</Ident> : <Hole w={132} />}
        tag={cause?.verdict.says && <Tag tone={cause.verdict.still ? "bad" : "quiet"}>{cause.verdict.says}</Tag>}
        actions={cause?.issue && <ButtonLink render={<Go {...toOf({ is: "issue", id: cause.issue })} />}>Open issue</ButtonLink>}
        footer={again && (!cause ? <Hole w={92} as="control" /> : <ManyButtons main="first" verbs={["requeue", "ignore"]} count={cause.runs} which={{ filter: { state: "failed", kind: cause.kind, cause: cause.id } }} />)}
      >
        <Measure {...(cause && say.read(say.times(cause.runs, "run")))} aside={cause && rows?.[0] ? `last ${say.ago(rows[0].at)}` : undefined} />
        <StepArea waiting={!cause} values={cause?.bars} />
      </Block>
      <Block kind="logs" title="Error">{cause ? <Stack>{cause.message}</Stack> : <Code lang="text" waiting={1} />}</Block>
      <Block fills kind="run" title="Runs" meta={cause && say.count(cause.runs)} actions={cause && cause.runs > FEW && <Button kind="quiet" onClick={onAll}>{`All ${say.count(cause.runs)}`}</Button>}>
        <Lines label="Its runs" waiting={!rows}>{rows?.slice(0, FEW).map((run, nth) => <Line key={`${run.id} ${run.at}`} nth={nth} to={{ is: "run", id: run.id, trace: run.trace }} name={run.said ? run.about : <Ident>{run.about || run.id}</Ident>} note={run.customer} figure={endedAt(run.at)} />)}</Lines>
      </Block>
    </>
  );
}
