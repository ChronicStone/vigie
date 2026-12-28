import type { ProviderPage } from "@server/api/providers.ts";
import { Go } from "@web/lib/go.tsx";
import { at, count, length } from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Hole, Line, Lines, Measure, Meter, Name, Pad, Squares, Tag, usePlan } from "../kit/index.ts";
import { askerOf } from "./statement.tsx";

export const providerOf = (host: string) => ({ is: "provider", name: host }) satisfies Subject;
type Trouble = NonNullable<ProviderPage["trouble"]>;

/** One call in six that fails is not a provider that is down. */
const isDown = ({ asked, refused }: Trouble) => refused * 2 >= asked;
/** It said no, or it did not answer: two troubles, two words. */
export const TroubleTag = ({ trouble }: { trouble: Trouble | null }) => (trouble ? <Tag tone="bad">{`${trouble.status !== 0 && trouble.status < 500 ? "Refuses" : isDown(trouble) ? "Down" : "Failing"} since ${at(trouble.since)}`}</Tag> : null);

/** One square for each that waits, as many in a row as the narrowest place of the block has room for. More than three rows say nothing more: the figure does. */
const [ROW, ROWS] = [28, 3];
const rowsOf = (many: number) => Array.from({ length: Math.min(ROWS, Math.ceil(many / ROW)) }, (_, i) => Math.min(ROW, many - i * ROW));

const jobOf = (id: string) => ({ is: "job", name: id }) satisfies Subject;
type Held = ProviderPage["waiting"][number];
/** What cannot leave because of it: the longest queue, one square for each that waits, then the others. */
export function WaitingFor({ queues }: { /** Left out while they are on their way. */ queues?: readonly Held[] }) {
  const [first, ...others] = queues ?? [];
  const plan = usePlan("waiting for", first && { rows: rowsOf(first.waiting).length, others: others.length }, { rows: 1, others: 0 });
  return (
    <Block kind="queue" title="Waiting for it" actions={first ? <ButtonLink render={<Go {...toOf(jobOf(first.id))} />}>Open queue</ButtonLink> : <Hole w={96} as="control" />}>
      <Pad>{first ? <Name of={jobOf(first.id)} bare /> : <p><Hole w={120} /></p>}</Pad>
      {first ? <Measure value={count(first.waiting)} bad label={first.noun || "jobs"} aside={`oldest ${length(first.oldest)}`} /> : <Measure />}
      <Pad>{first ? rowsOf(first.waiting).map((many, i) => <div key={i}><Squares of={Array.from({ length: many }, () => "bad")} says={`${count(many)} of ${count(first.waiting)} wait`} /></div>) : Array.from({ length: plan.rows }, (_, i) => <p key={i}><Hole w={i < plan.rows - 1 ? "100%" : "60%"} /></p>)}</Pad>
      {(first ? others.length : plan.others) > 0 && <Lines label="Other queues that wait" waiting={first ? false : plan.others}>{others.map(({ id, waiting }) => <Line key={id} name={<Name of={jobOf(id)} plain bare />} figure={count(waiting)} to={jobOf(id)} />)}</Lines>}
    </Block>
  );
}

/** Who calls it, the most first: where nothing waits for it. */
export function CalledBy({ of, over }: { of: readonly ProviderPage["callers"][number][] | undefined; /** How far back they were looked for, when the period has none. */ over?: string }) {
  const most = Math.max(1, ...(of ?? []).map(({ calls }) => calls));
  return (
    <Block kind="service" title="Called by" meta={over}>
      <Lines label="Called by" waiting={!of}>{of?.slice(0, 4).map((one) => <Line key={one.entry} name={<Name of={askerOf(one)} plain bare />} state={<Meter value={one.calls} of={most} label={`${count(one.calls)} calls`} />} figure={count(one.calls)} to={askerOf(one)} />)}</Lines>
    </Block>
  );
}
