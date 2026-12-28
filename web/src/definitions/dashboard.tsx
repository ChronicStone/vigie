import { useSearch } from "@tanstack/react-router";
import { type ReactNode, useEffect } from "react";
import { useSetScope, type RootSearch } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { BarTools, PageName } from "@web/shell/bar.tsx";
import { CopyToEdit } from "../boards/elsewhere.tsx";
import { Silent } from "@web/shell/silent.tsx";
import { OneShade } from "../question/inks.tsx";
import { Sheet } from "../kit/index.ts";
import { useFilled, useLayouts, type Subject } from "@web/lib/definitions.ts";
import { orderOf, piecesOf, spoken, type Piece } from "./order.ts";
// It is nothing but such pieces: they come with it, or it would stand empty while they do.
import Own from "./own.tsx";

/** A dashboard written in the project's definitions. The code is where it changes, so nothing here edits it. */
export default function CodeDashboard({ id, waiting }: { id: string; /** Stands while its period is set. */ waiting: ReactNode }) {
  const { layouts } = useLayouts();
  const search = useSearch({ strict: false }) as RootSearch;
  const set = useSetScope();
  const of: Subject = { screen: "dashboard", name: id };
  const own = layouts.dashboards[id];
  const pieces = own ? piecesOf(orderOf([], { at: ["dashboards", id, "show"], blocks: own.show })) : [];
  const filled = useFilled(of, pieces.some(({ is }) => is === "card"));
  // It opens on the period its author chose, until the reader or a link says another.
  const opens = own?.period && !search.range && !search.from ? own.period : undefined;
  useEffect(() => { if (opens) set({ range: opens }); }, [opens, set]);
  if (!own || opens) return waiting;
  return (
    <>
      <PageName>{own.title ?? spoken(id)}</PageName>
      <BarTools><CopyToEdit to={toOf({ is: "dashboard", id }).to} /></BarTools>
      <OneShade key={id}><Silent><Sheet>
        {pieces.filter((piece): piece is Exclude<Piece, { is: "built" }> => piece.is !== "built").map((piece, i) => <Own key={i} piece={piece} of={of} values={filled.data ?? (filled.isError ? {} : undefined)} />)}
      </Sheet></Silent></OneShade>
    </>
  );
}
