import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { boardFn, boardTileFn, dropDraftFn, saveDraftFn } from "@web/fns/boards.ts";
import { keyOf } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { useScope } from "@web/lib/scope.ts";
import { Button } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { BarLeave, BarTools, PageName } from "../shell/bar.tsx";
import { sayRefused } from "../shell/refused.ts";
import type { Kept } from "./board.tsx";
import { Builder } from "./builder.tsx";
import { useDraft } from "./draft.ts";
import { PhoneOrder } from "./phone.tsx";
import { Reading } from "./sheet.tsx";

const TEN = 600_000;

/** The dashboard while it is changed: its draft, its builder or the order of a phone, and the way out. It comes when it is opened, not with the page. */
export function Editing({ board: { id, title, board, phone, version, draft: hasDraft }, first, onLeave }: { board: Kept; /** Selected when it opens. */ first?: string | number; onLeave: () => void }) {
  const isNew = version === 0 && hasDraft;
  const scope = useScope();
  const narrow = useNarrow();
  const draft = useDraft(id);
  const client = useQueryClient();
  const go = useGo();
  const [saving, setSaving] = useState(false);
  // The menu hardly moves: it is asked once in ten minutes, not at every tick of the clock.
  const [from, to] = [Math.floor(scope.from / TEN) * TEN, Math.ceil(scope.to / TEN) * TEN];
  const around = useMemo(() => ({ env: scope.env, from, to }), [scope.env, from, to]);
  const kept = useMemo(() => JSON.parse(board) as Parameters<typeof Reading>[0]["board"], [board]);

  /** The page is read again: it says if there is a draft, and what was saved. */
  const leave = async (saved = false) => {
    await draft.settle().catch(() => {});
    await client.invalidateQueries({ queryKey: [keyOf(boardFn)] });
    draft.clear();
    if (isNew && !saved) go("/dashboards");
    else onLeave();
  };
  const save = async () => {
    setSaving(true);
    try {
      await draft.settle();
      if (draft.changed || isNew) {
        const made = await saveDraftFn({ data: { id, seen: draft.version, ...(scope.range !== "custom" && { period: scope.range }) } });
        // Somebody saved before, and a step has nothing to change any more: the rail says which, and Save says yes to it.
        if ("lost" in made) return void await draft.look();
        void client.invalidateQueries({ predicate: ({ queryKey }) => queryKey[0] !== keyOf(boardTileFn) });
      } else await dropDraftFn({ data: { id } });
      await leave(true);
    } catch (error) {
      sayRefused(error, save);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <PageName tag={draft.changed || isNew ? "Draft" : undefined}>{title}</PageName>
      <BarTools alone last>
        {draft.canUndo && <Button kind="quiet" icon="undo" onClick={draft.undo}>Undo</Button>}
        <BarLeave onPress={() => void leave()}>Leave</BarLeave>
        <Button kind="primary" working={saving} onClick={() => void save()}>Save</Button>
      </BarTools>
      {!draft.doc ? <Reading board={kept} phone={phone ?? undefined} /> : narrow ? <PhoneOrder doc={draft.doc} onDo={draft.take} /> : <Builder draft={draft} doc={draft.doc} first={first} around={around} />}
    </>
  );
}
