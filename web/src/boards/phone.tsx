import { type KeyboardEvent, type PointerEvent as Press, useState } from "react";
import type { Tile } from "../../../server/boards/board.ts";
import { phoneOrder } from "../../../server/boards/sheet.ts";
import type { Doc } from "../../../server/boards/steps.ts";
import { Icon, StepArea } from "../kit/index.ts";
import { useDrawn } from "../question/drawn.tsx";
import css from "./builder.module.css";
import { follow } from "@web/lib/follow.ts";
import type { Doing } from "./hands.tsx";

const HIGH = 56;
/** A phone reads down: what can be chosen there is what comes first. The board of a computer does not move. */
export function PhoneOrder({ doc, onDo }: { doc: Doc; onDo: Doing }) {
  const ids = phoneOrder(doc.sheet, doc.phone);
  const [held, setHeld] = useState<{ id: string; y: number; ids: string[] } | null>(null);
  const shown = held?.ids ?? ids;
  const moved = (id: string, to: number) => ids.filter((one) => one !== id).toSpliced(Math.max(0, Math.min(ids.length - 1, to)), 0, id);
  const take = (event: Press, id: string) => {
    event.preventDefault();
    const [from, scroll] = [ids.indexOf(id), (event.currentTarget as HTMLElement).closest<HTMLElement>("main")];
    const start = event.clientY + (scroll?.scrollTop ?? 0);
    let next = ids;
    follow(event.nativeEvent, {
      move(_, y) {
        const at = Math.max(0, Math.min((ids.length - 1) * HIGH, from * HIGH + y + (scroll?.scrollTop ?? 0) - start));
        next = moved(id, Math.round(at / HIGH));
        setHeld({ id, y: at, ids: next });
      },
      end(kept) { setHeld(null); if (kept && next.join() !== ids.join()) onDo({ do: "phone", order: next }); },
    }, scroll);
  };
  const step = (event: KeyboardEvent, id: string) => {
    const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!by) return;
    event.preventDefault();
    onDo({ do: "phone", order: moved(id, ids.indexOf(id) + by) });
  };
  return (
    <div className={css.order} style={{ height: ids.length * HIGH }} role="list">
      {/* In one order in the page, whatever the hand does: an element that moves in it loses its movement. */}
      {ids.toSorted().map((id) => (
        <div key={id} role="listitem" data-held={held?.id === id || undefined} data-last={shown.at(-1) === id ? "" : undefined} style={{ transform: `translateY(${held?.id === id ? held.y : shown.indexOf(id) * HIGH}px)` }}>
          <button type="button" aria-label={`Move ${doc.tiles[id]!.title}`} onPointerDown={(event) => take(event, id)} onKeyDown={(event) => step(event, id)}><Icon name="drag" /></button>
          <span>{doc.tiles[id]!.title || "Chart"}</span>
          <Curve tile={doc.tiles[id]!} />
        </div>
      ))}
    </div>
  );
}
function Curve({ tile }: { tile: Tile }) {
  const { data } = useDrawn(tile.as === "top" || tile.as === "table" ? tile : { ...tile, as: "number" });
  return <i>{data?.drawing.is === "number" && data.drawing.values.length > 1 && <StepArea values={data.drawing.values} height={22} />}</i>;
}
