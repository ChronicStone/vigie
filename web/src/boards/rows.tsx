import type { ReactNode } from "react";
import type { Listed } from "@server/api/boards.ts";
import { type Asked, columnsOf, Named, Table } from "../kit/index.ts";
import { useGo } from "../shell/go.tsx";
import { kindOf } from "./kind.ts";
import { MADE, madeIn } from "./list.tsx";

const column = columnsOf<Listed>();
const COLUMNS = [
  column.accessor("title", { header: "Name", cell: ({ row: { original: { title, main } } }) => <Named kind={main ? kindOf(main) : "boards"}><>{title}</></Named> }),
  column.accessor((one) => MADE[madeIn(one)], { id: "made", header: "Made", meta: { width: "112px" } }),
  column.accessor(({ by }) => by ?? "", { id: "by", header: "By", meta: { width: "200px", phone: false } }),
  column.accessor(({ charts }) => charts.length, { id: "charts", header: "Charts", meta: { width: "96px", align: "end" } }),
];
export default function Rows({ of, rows, empty }: { of: Asked<unknown>; rows: Listed[] | undefined; empty: ReactNode }) {
  const go = useGo();
  return <Table of={of} label="Dashboards" columns={COLUMNS} rows={rows} rowId={({ to }) => to} onOpen={go} empty={empty} />;
}
