import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Draft } from "@server/api/drafts.ts";
import { newId } from "../../../server/boards/board.ts";
import { between, type Difference, type Doc, lastDone, merged, nextUndone, type Op, play, redo, type Step, taken, undo } from "../../../server/boards/steps.ts";
import { changeDraftFn, draftFn } from "@web/fns/boards.ts";
import { errorText } from "@web/lib/api.ts";
import { toast } from "../kit/index.ts";

const NONE: Difference = { put: [], gone: [] };
const isEmpty = ({ put, gone }: Difference) => put.length === 0 && gone.length === 0;
const both = (first: Difference, then: Difference): Difference => {
  const put = merged(first.put, then);
  const has = new Set(put.map(({ id }) => id));
  return { put, gone: [...new Set([...first.gone, ...then.gone])].filter((id) => !has.has(id)) };
};
/** Asked often enough to see an agent work and somebody else's save. Sent once the hand rests. */
const [EACH, SOON] = [1500, 250];

/** The draft on both sides. What the server has not said yet counts over what it says, so nothing on screen ever jumps back. */
class Shared {
  told: Draft | null = null;
  steps: readonly Step[] = [];
  #sent = NONE;
  #next = NONE;
  #going: Promise<void> | null = null;
  #later: ReturnType<typeof setTimeout> | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #id: string;
  constructor(id: string) { this.#id = id; }

  listen = (tell: () => void) => { this.#listeners.add(tell); return () => void this.#listeners.delete(tell); };
  now = () => this.steps;
  #show() {
    const next = merged(merged(this.told?.steps ?? [], this.#sent), this.#next);
    this.steps = next;
    for (const tell of this.#listeners) tell();
  }
  #hear(told: Draft | null) {
    if (JSON.stringify(told) === JSON.stringify(this.told)) return;
    this.told = told;
    this.#show();
  }
  async ask() {
    // An answer that leaves while something is on its way would not know it.
    if (this.#going) return;
    const told = await draftFn({ data: { id: this.#id } });
    if (!this.#going) this.#hear(told);
  }
  change = (next: (steps: readonly Step[]) => Step[]) => {
    const step = between(this.steps, next(this.steps));
    if (isEmpty(step)) return;
    this.#next = both(this.#next, step);
    this.#show();
    clearTimeout(this.#later);
    this.#later = setTimeout(() => void this.settle(), SOON);
  };
  /** Until everything is on the server. */
  settle = async (): Promise<void> => {
    clearTimeout(this.#later);
    if (this.#going) await this.#going;
    if (isEmpty(this.#next)) return;
    this.#going = this.#send();
    await this.#going;
    this.#going = null;
    return isEmpty(this.#sent) ? this.settle() : undefined;
  };
  async #send() {
    [this.#sent, this.#next] = [this.#next, NONE];
    try {
      this.told = await changeDraftFn({ data: { id: this.#id, ...this.#sent } });
      this.#sent = NONE;
    } catch (error) {
      [this.#sent, this.#next] = [NONE, both(this.#sent, this.#next)];
      toast(errorText(error));
      // Said, and tried again with the next change.
      throw error;
    } finally {
      this.#show();
    }
  }
  /** What was on screen is saved, or dropped. */
  clear = () => { clearTimeout(this.#later); [this.told, this.#sent, this.#next] = [null, NONE, NONE]; this.#show(); };
}

/** What someone is changing: the steps of the draft, and the board they give on the last version. It is on the server a moment later: there after a reload, on another computer, and an agent writes in the same one. */
export function useDraft(id: string) {
  const shared = useMemo(() => new Shared(id), [id]);
  const steps = useSyncExternalStore(shared.listen, shared.now, shared.now);
  useEffect(() => {
    let on = true;
    const ask = async () => { await shared.ask().catch(() => {}); if (on) later = setTimeout(ask, EACH); };
    let later = setTimeout(ask, 0);
    // Whoever leaves the page in the middle of a change does not lose it.
    return () => { on = false; clearTimeout(later); void shared.settle().catch(() => {}); };
  }, [shared]);
  const { told } = shared;
  const from = told?.doc;
  const held = useMemo(() => (from ? (JSON.parse(from) as Doc) : null), [from]);
  const { doc, lost } = useMemo(() => (held ? play(held, steps) : { doc: null, lost: [] }), [held, steps]);
  const act = useMemo(() => ({
    take: (op: Op, more: { key?: string } = {}) => { const step: Step = { id: newId(), at: Date.now(), op, ...more }; shared.change((was) => taken(was, step)); },
    undo: () => shared.change(undo), redo: () => shared.change(redo), settle: shared.settle, clear: shared.clear, look: () => shared.ask(),
  }), [shared]);
  return { ...act, held, doc, steps, lost, version: told?.version ?? 0, since: told?.since ?? [], changed: Boolean(doc && held) && JSON.stringify(doc) !== JSON.stringify(held), canUndo: lastDone(steps) !== undefined, canRedo: nextUndone(steps) !== undefined };
}
