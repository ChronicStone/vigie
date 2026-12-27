import { useEffect, useRef } from "react";
import type { Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { aboutOf, type Doc } from "../../../server/boards/steps.ts";
import { at as when } from "@web/lib/say.ts";
import { PixelIcon } from "../kit/index.ts";
import css from "./builder.module.css";
import { Did } from "./did.tsx";
import type { useDraft } from "./draft.ts";
import { saidOf } from "./said.ts";

/** Somebody saved while this draft was made: it stands on what they saved. What of it has nothing to change any more is named. */
export function Since({ draft: { since, lost }, doc, metrics }: { draft: ReturnType<typeof useDraft>; doc: Doc; metrics: readonly Metric[] }) {
  // The names of charts that are not there any more.
  const known = useRef(new Map<string, Tile>());
  useEffect(() => { for (const tile of Object.values(doc.tiles)) known.current.set(tile.id, tile); }, [doc.tiles]);
  const [last] = since;
  if (!last) return null;
  return (
    <section className={css.done} aria-label={last.by}>
      <header><PixelIcon kind="person" head /><h2>{last.by}</h2><span>Saved</span><time>{when(last.at, "short")}</time></header>
      {lost.map((step) => {
        const [id] = aboutOf(step.op);
        const tile = id ? known.current.get(id) : undefined;
        return <Did key={step.id} tile={tile} said={saidOf(step.op, tile, metrics)}><span>Gone</span></Did>;
      })}
    </section>
  );
}
