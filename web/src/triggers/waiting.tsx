import type { triggersPage } from "@server/api/triggers.ts";
import { decideFn } from "@web/fns/approvals.ts";
import { useAct } from "@web/lib/api.ts";
import { left } from "@web/lib/moment.ts";
import { Block, Button, Hole, Ident, Line, Lines, Measure, Name, Pad, Pairs } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { refused } from "../shell/refused.ts";
import css from "./triggers.module.css";

type Asks = ReturnType<typeof triggersPage>["waiting"][number];
const saysOf = ({ says, kind }: Asks) => (kind ? `${says}, ${kind}` : says);
/** What agents ask, the oldest first. Each is answered here: the first with all there is to know of it, the others on their line, and their page has the rest. */
export function Waiting({ one, others }: { one?: Asks; others: Asks[] }) {
  const decide = useAct(decideFn);
  if (!one) return <Block span={4} kind="person" title="Waiting for you" first ruled footer={<><Hole w={64} as="control" /><Hole w={72} as="control" /></>}><Measure /><Pairs waiting={["Asked by", "After", "Left"]} /></Block>;
  const { says, kind, why, by, about, after, expires } = one;
  /** `of`: which one it is, where its button does not stand under its words. */
  const answer = ({ id }: Asks, yes: boolean, of?: string) => {
    const word = yes ? "Allow" : "Refuse";
    return <Button kind={yes && !of ? "primary" : "secondary"} aria-label={of && `${word}: ${of}`} disabled={decide.isPending} working={decide.isPending && decide.variables.id === id && decide.variables.yes === yes} onClick={() => decide.mutate({ id, yes }, { onError: refused })}>{word}</Button>;
  };
  const answers = <>{answer(one, true)}{answer(one, false)}</>;
  return (
    <Block span={4} kind="person" title="Waiting for you" actions={<span className={css.did}><b>{others.length + 1}</b></span>} first ruled footer={!others.length && answers}>
      <Measure value={says} label={kind ? <Ident>{kind}</Ident> : why} />
      <Pairs of="what an agent asks" rows={[by !== null && ["Asked by", by], about && [after ? "After" : "Issue", <Go key="issue" to={`/issues/${about.id}`}>{after || about.title}</Go>], ["Left", left(expires)]]} />
      {/* Under what they answer, and never under the last of the others. */}
      {others.length > 0 && <Pad><div className={css.answers}>{answers}</div></Pad>}
      {others.length > 0 && <Lines label="Then" headed={{ count: others.length }}>{others.map((other, nth) => <Line key={other.id} nth={nth} whole name={<Name bare of={{ is: "approval", id: other.id, name: saysOf(other) }} />} note={other.after && `After ${other.after.toLowerCase()}`} figure={left(other.expires)} control={<>{answer(other, true, saysOf(other))}{answer(other, false, saysOf(other))}</>} />)}</Lines>}
    </Block>
  );
}
