import { useEffect, useMemo, useRef, useState } from "react";
import { chartAt, newId, type Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { inKeys } from "../../../server/boards/names.ts";
import type { Doc } from "../../../server/boards/steps.ts";
import { order } from "../../../server/boards/sheet.ts";
import { metricsFn } from "@web/fns/boards.ts";
import { useFn } from "@web/lib/api.ts";
import { Hidden } from "../kit/index.ts";
import { Agents, useMarks } from "./agents.tsx";
import css from "./builder.module.css";
import type { Around } from "../question/use.ts";
import { Chosen } from "./chosen.tsx";
import type { useDraft } from "./draft.ts";
import { Hands, type Take } from "./hands.tsx";
import { Metrics } from "./metrics.tsx";
import { metricOf } from "../question/ask.ts";
import { Since } from "./since.tsx";

const TEN = 600_000;
const isTyping = (target: EventTarget | null) => target instanceof Element && Boolean(target.closest("input, textarea, [contenteditable], [data-keys-stay-here], [role=dialog], [role=listbox]"));

/** The board and its rail: what is selected above, everything that can be drawn below. */
export function Builder({ draft, doc, first, around }: { draft: ReturnType<typeof useDraft>; doc: Doc; /** Selected when it opens. */ first?: string | number; around: Around }) {
  const { take: onDo, undo, redo } = draft;
  const [wanted, choose] = useState<string[]>(() => { const one = first === undefined ? undefined : chartAt(doc, first); return one === undefined ? [] : [one]; });
  const [said, say] = useState("");
  const keys = useMemo(() => [...new Set(Object.values(doc.tiles).flatMap((tile) => ("ask" in tile ? [inKeys(tile.ask).from] : [])))].toSorted(), [doc.tiles]);
  const listed = useFn(metricsFn, { ...around, keys }, { staleTime: TEN, refetchInterval: false, moves: ["keys"] }).data;
  /** Those that were found by typing, and are used. */
  const [met, meet] = useState<readonly Metric[]>([]);
  const metrics = useMemo(() => listed && [...new Map([...met, ...listed.metrics].map((one) => [one.key, one])).values()], [listed, met]);
  const hold = useRef<Take | null>(null);
  // One that was just undone is not selected any more.
  const chosen = useMemo(() => wanted.filter((id) => doc.tiles[id]), [wanted, doc.tiles]);

  const [alone] = chosen.length === 1 ? chosen : [];
  const on = alone ? doc.tiles[alone] : undefined;
  const shows = on && "ask" in on ? metricOf(on.ask, metrics ?? [])?.key : undefined;

  const marks = useMarks(draft.steps);
  const add = (tile: Tile) => { onDo({ do: "add", all: [{ tiles: [tile], at: { under: doc.sheet.at(-1)?.id ?? null }, band: `band-${newId()}` }] }); choose([tile.id]); };
  /** Each beside the one it is a copy of. */
  const copy = () => {
    if (!chosen.length) return;
    const all = chosen.map((id) => ({ tiles: [{ ...doc.tiles[id]!, id: newId() }], at: { beside: [id], side: "right" as const }, band: `band-${newId()}` }));
    onDo({ do: "add", all });
    choose(all.map(({ tiles: [tile] }) => tile!.id));
  };
  const remove = () => { if (chosen.length) onDo({ do: "remove", ids: chosen }); choose([]); };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event.target)) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const does = mod && key === "z" ? (event.shiftKey ? redo : undo) : mod && key === "d" ? copy : mod && key === "a" ? () => choose(order(doc.sheet)) : mod ? null : key === "backspace" || key === "delete" ? remove : key === "escape" ? () => choose([]) : null;
      if (!does) return;
      event.preventDefault();
      event.stopPropagation();
      does();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className={css.builder}>
      <Hands doc={doc} marks={marks} chosen={chosen} onChoose={choose} onDo={onDo} onSay={say} take={hold} />
      <aside className={css.rail} aria-label="Builder">
        <Since draft={draft} doc={doc} metrics={metrics ?? []} />
        <Agents steps={draft.steps} held={draft.held ?? doc} doc={doc} metrics={metrics ?? []} onDo={onDo} onShow={(id) => choose([id])} />
        <Chosen tiles={chosen.map((id) => doc.tiles[id]!)} metrics={metrics ?? []} around={around} more={listed?.more ?? false} onMeet={(one) => meet((all) => [...all, one])} onDo={onDo} onCopy={copy} onRemove={remove} />
        <Metrics metrics={listed?.metrics} more={listed?.more ?? false} around={around} shows={shows} onMeet={(one) => meet((all) => [...all, one])} onTake={(...taken) => hold.current?.(...taken)} onAdd={add} />
      </aside>
      <Hidden><span role="status">{said}</span></Hidden>
    </div>
  );
}
