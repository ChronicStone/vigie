import { useMemo } from "react";
import type { Tile } from "../../../server/boards/board.ts";
import type { Metric } from "../../../server/boards/catalog.ts";
import { aboutOf, counted, type Doc, type Step } from "../../../server/boards/steps.ts";
import { at as when, times } from "@web/lib/say.ts";
import { IconButton, PixelIcon } from "../kit/index.ts";
import css from "./builder.module.css";
import { Did } from "./did.tsx";
import type { Doing } from "./hands.tsx";
import { saidOf } from "./said.ts";

type Theirs = Step & { agent: string };
/** What agents did in this draft and nobody took back, by agent. */
const theirsIn = (steps: readonly Step[]) => { const all = new Map<string, Theirs[]>(); for (const step of counted(steps)) if (step.agent && step.op.do !== "back") all.set(step.agent, [...(all.get(step.agent) ?? []), step as Theirs]); return all; };

/** Which agent each chart is marked with. One that a person has changed since is theirs. */
export function useMarks(steps: readonly Step[]): ReadonlyMap<string, string> {
  return useMemo(() => {
    const marks = new Map<string, string>();
    for (const { agent, op } of counted(steps)) for (const id of aboutOf(op)) if (agent) marks.set(id, agent); else if (op.do === "set") marks.delete(id);
    return marks;
  }, [steps]);
}

/** What an agent did, one row for each step: what it is, and the way back. */
export function Agents({ steps, held, doc, metrics, onDo, onShow }: { steps: readonly Step[]; /** As it was saved. */ held: Doc; doc: Doc; metrics: readonly Metric[]; onDo: Doing; onShow: (id: string) => void }) {
  const all = useMemo(() => theirsIn(steps), [steps]);
  /** One that was removed still has its name. */
  const known = useMemo(() => new Map<string, Tile>([...Object.values(held.tiles), ...steps.flatMap(({ op }) => (op.do === "add" ? op.all.flatMap(({ tiles }) => tiles) : [])), ...Object.values(doc.tiles)].map((tile) => [tile.id, tile])), [steps, held.tiles, doc.tiles]);
  return [...all].map(([agent, theirs]) => (
    <section key={agent} className={css.done} aria-label={agent}>
      <header><PixelIcon kind="agent" head /><h2>{agent}</h2><span>{times(theirs.length, "change")}</span><time>{when(Math.max(...theirs.map(({ at }) => at)), "short")}</time></header>
      <div>
        {theirs.map((step) => {
          const [id] = aboutOf(step.op);
          const tile = id ? known.get(id) : undefined;
          return (
            <Did key={step.id} tile={tile} said={saidOf(step.op, undefined, metrics)} why={step.why} onShow={id && doc.tiles[id] ? () => onShow(id) : undefined}>
              <IconButton kind="quiet" icon="undo" label="Take back" onClick={() => onDo({ do: "back", ids: [step.id] })} />
            </Did>
          );
        })}
      </div>
    </section>
  ));
}
