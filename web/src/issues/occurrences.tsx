import { type ReactNode, useState } from "react";
import type { IssuePage } from "@server/api/issues.ts";
import { useGo } from "@web/lib/go.tsx";
import { toggled } from "@web/lib/query.ts";
import { at, clock, count, day } from "@web/lib/say.ts";
import { Answer, Block, Button, Code, type Columns, columnsOf, CopyButton, Empty, Name, Note, Split, Table, usePlan } from "../kit/index.ts";
import { FieldsToCome, RecordedFields } from "../shell/recorded-fields.tsx";
import { Before, keyOf, nested, useTold } from "./occurrence.tsx";

type One = IssuePage["latest"][number];
const one = columnsOf<One>();
/** To the second: one work often fails many times in a minute. */
const whenOf = (time: number) => (at(time) === clock(time) ? clock(time, "second") : `${day(time)}, ${clock(time, "second")}`);
const WHEN = one.accessor("at", { header: "When", enableSorting: false, cell: (cell) => whenOf(cell.getValue()), meta: { width: "150px" } });
const CUSTOMER = one.accessor("customer", { header: "Customer", enableSorting: false, meta: { width: "minmax(0, 1fr)", waits: "word" } });
const JOB = one.accessor("task", { header: "Job", enableSorting: false, cell: (cell) => cell.getValue() && <Name of={{ is: "run", id: cell.getValue() }} plain bare />, meta: { width: "172px", phone: false } });
const RELEASE = one.accessor("version", { header: "Release", enableSorting: false, cell: (cell) => cell.getValue() && <Name of={{ is: "release", name: cell.getValue() }} plain bare />, meta: { width: "96px", align: "end", phone: false } });
const COLUMNS: Columns<One> = [WHEN, CUSTOMER, RELEASE];
const OF_JOBS: Columns<One> = [WHEN, CUSTOMER, JOB, RELEASE];
const SHORT: Columns<One> = [WHEN, CUSTOMER];

type Props = { fp: string; issue: IssuePage | undefined; /** The one that is asked for. Left out, the last one. */ picked: string | undefined; onPick: (key: string) => void };
/** Which one is read. A link may ask for one that is older than the list: it is gone, and no other is read under its name. The one that somebody reads stays while newer ones push it out. */
export function useRead(issue: IssuePage | undefined, picked: string | undefined): { read: One | undefined; isGone: boolean } {
  const [held, hold] = useState<One>();
  if (picked === undefined) return { read: issue?.latest[0], isGone: false };
  const found = issue?.latest.find((each) => keyOf(each) === picked);
  if (found && (!held || keyOf(held) !== picked)) hold(found);
  const read = found ?? (held && keyOf(held) === picked ? held : undefined);
  return { read, isGone: !read && Boolean(issue?.latest.length) };
}
/** Said once, in the place of what it was. */
const Gone = ({ issue, onPick }: Pick<Props, "issue" | "onPick">) => <Empty action={<Button onClick={() => onPick(keyOf(issue!.latest[0]!))}>Latest occurrence</Button>}>This occurrence is gone</Empty>;

/** As many as the server gives. */
const MOST = 50;

/** The last fifty times, whatever the period. */
function List({ columns, issue, read, onPick }: Pick<Props, "issue" | "onPick"> & { read: One | undefined; columns: Columns<One> }) {
  const shown = issue?.latest.length ?? 0;
  return (
    <Block list title="Occurrences">
      <Table label="Occurrences" columns={columns} rows={issue?.latest} rowId={keyOf} selected={read && keyOf(read)} onSelect={onPick} empty={<Empty kind="issue">No occurrence is kept</Empty>} />
      {shown > 0 && (shown >= MOST || issue!.errors > shown) && <Note>{`Last ${count(shown)}`}</Note>}
    </Block>
  );
}

/** Each time it happened, and what is known of the one that is picked. */
export function Occurrences({ open, onClose, ...props }: Props & { /** On a small screen it comes over the list. */ open: boolean; onClose: () => void }) {
  const go = useGo();
  const isJob = usePlan("occurrences of a job", props.issue && props.issue.kind === "queue", false);
  const { read, isGone } = useRead(props.issue, props.picked);
  const { asked, plan } = useTold(props.fp, read);
  const rail: ReactNode = props.issue && !read ? null : (
    <>
      <Before fp={props.fp} issue={props.issue} one={read} isBeside />
      <Answer of={asked} waiting={<FieldsToCome names={plan.names} />}>{({ attributes }) => <RecordedFields of={Object.entries(attributes)} onField={(name, value) => go(read!.event ? "/logs" : "/traces", { q: toggled("", name, value) })} />}</Answer>
    </>
  );
  return <Split label="This occurrence" open={open} onClose={onClose} rail={rail}>{isGone && <Gone {...props} />}<List {...props} read={read} columns={isJob ? OF_JOBS : COLUMNS} /></Split>;
}

/** The whole record of one of them, as the app sent it. On a small screen the list comes first, and Back returns to it. */
export function Record(props: Props) {
  const { read, isGone } = useRead(props.issue, props.picked);
  const { asked, plan } = useTold(props.fp, read);
  const written = (told: NonNullable<typeof asked.data>) => JSON.stringify({ at: new Date(read!.at).toISOString(), ...(told.version && { release: told.version }), ...(read!.customer && { customer: read!.customer }), ...(told.says && { message: told.says }), ...nested(told.attributes) }, null, 2);
  return (
    <Split label="Occurrences" open={props.picked !== undefined} lead={<List {...props} read={read} columns={SHORT} />}>
      {isGone ? <Gone {...props} /> : (!props.issue || read) && (
        <Block kind="logs" title="Record" meta={read && whenOf(read.at)} actions={asked.data && <CopyButton text={written(asked.data)} />}>
          <Answer of={asked} waiting={<Code lang="json" waiting={plan.names.length + 4} />}>{(told) => <Code lang="json">{written(told)}</Code>}</Answer>
        </Block>
      )}
    </Split>
  );
}
