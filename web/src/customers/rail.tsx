import type { CustomerFile } from "@server/api/customer.ts";
import type { CustomerRow } from "@server/api/customers.ts";
import { customerFileFn } from "@web/fns/customers.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { Answer, Block, ButtonLink, columnsOf, type Columns, Hole, Measure, StepArea, Table, usePlan } from "../kit/index.ts";
import { LatestBlock, latestOf } from "./blocks.tsx";
import css from "./customers.module.css";
import { agoOf, customerTo, worthOf } from "./words.ts";

const row = columnsOf<CustomerRow>();
const SAME: Columns<CustomerRow> = [
  row.accessor("name", { header: "Customer", enableSorting: false, meta: { width: "minmax(0, 1fr)" } }),
  row.accessor((one) => one.trouble?.at ?? 0, { id: "since", header: "Since", enableSorting: false, cell: ({ row: { original: { trouble } } }) => trouble && (trouble.waits ? say.since(trouble.at, Date.now()) : agoOf(trouble.at)), meta: { width: "110px", align: "end" } }),
];
/** As many as a rail shows of those who have the same trouble. */
const FEW = 6;

/** What the rail keeps for its next wait: whether the curve of what they spend is there, and how many things happened. */
type Plan = { curve: boolean; latest: number; same: boolean };
const FIRST: Plan = { curve: true, latest: 3, same: false };

/** One customer beside the list: what they are worth, who else has their trouble, and the last things that happened to them. */
export function CustomerRail({ row: one, rows, onSelect }: { row?: CustomerRow; rows: readonly CustomerRow[]; onSelect: (id: string) => void }) {
  const asked = useScoped(customerFileFn, { of: one?.of ?? "accounts", id: one?.id ?? "" }, { enabled: one !== undefined });
  const same = one?.trouble ? rows.filter((other) => other.id !== one.id && other.trouble?.cause === one.trouble!.cause) : [];
  const page = (file?: CustomerFile) => <Rail one={one} file={file} same={same} onSelect={onSelect} />;
  return <Answer key={one?.id} of={asked} waiting={page()}>{page}</Answer>;
}

function Rail({ one, file, same, onSelect }: { one?: CustomerRow; file?: CustomerFile; same: CustomerRow[]; onSelect: (id: string) => void }) {
  const months = file?.worth?.months ?? [];
  const plan = usePlan("a customer beside the list", file && one && { curve: months.length > 1, latest: latestOf(file).length, same: same.length > 0 }, FIRST);
  const to = one && <Go to={customerTo(one)} />;
  const trouble = one?.trouble;
  const [asked, word] = say.times(file?.requests ?? 0, "request").split(" ");
  return (
    <>
      <Block kind="person" tone={trouble ? "bad" : undefined} title={one?.name ?? <Hole w={120} />} link={to} actions={to ? <ButtonLink kind="quiet" render={to}>Open</ButtonLink> : <Hole w={48} as="control" />}>
        {!file ? <Measure /> : <Measure value={file.worth ? worthOf(file.worth.value, file.worth.currency) : asked} label={file.worth ? file.worth.note : word} aside={file.since && `since ${file.since.slice(0, 4)}`} />}
        {(file ? months.length > 1 : plan.curve) && <div className={css.calm}>{file ? <StepArea values={months} max={Math.max(...months) * 1.2} /> : <StepArea waiting />}</div>}
      </Block>
      {one ? same.length > 0 && (
        <Block kind="alert" title="Same trouble" meta={say.count(same.length)} actions={trouble?.causeTo && <ButtonLink kind="quiet" render={<Go to={trouble.causeTo.to} />}>{trouble.causeTo.label}</ButtonLink>}>
          <Table label="Same trouble" fit bare columns={SAME} rows={same.slice(0, FEW)} rowId={({ id }) => id} onOpen={onSelect} empty="" />
        </Block>
      ) : plan.same && <Block kind="alert" title="Same trouble"><Table label="Same trouble" fit bare columns={SAME} rows={undefined} rowId={({ id }) => id} empty="" /></Block>}
      <LatestBlock of={file} waiting={plan.latest} />
    </>
  );
}
