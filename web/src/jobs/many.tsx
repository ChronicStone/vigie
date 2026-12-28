import { lazy, Suspense, useState } from "react";
import type { Look, Picked } from "@server/api/bulk.ts";
import { bulkDryRunFn } from "@web/fns/tasks.ts";
import { useAct } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Button, type ButtonKind } from "../kit/index.ts";
import type { Verb } from "../shell/act.tsx";
import { refused } from "../shell/refused.ts";

/** It comes with the answer to the first press. */
const AskMany = lazy(() => import("./ask-many.tsx"));

export const DOES: Record<Verb, { button: string; will: string }> = {
  requeue: { button: "Retry", will: "will run again" },
  "run-now": { button: "Run now", will: "will run now" },
  cancel: { button: "Cancel", will: "will be cancelled" },
  ignore: { button: "Dismiss", will: "will be dismissed" },
};

/** One button for each action. A press asks the server what it would do, and the answer opens. */
export function ManyButtons({ verbs, which, count, main, onDone }: { /** The one that solves it first. */ verbs: readonly Verb[]; which: Picked; /** Printed on the buttons, where nothing else says it. */ count?: number; /** The first one is the black button: at the end of a bar, first in a block. */ main?: "first" | "last"; onDone?: () => void }) {
  const scope = useScope();
  const ask = useAct(bulkDryRunFn);
  const [found, setFound] = useState<{ verb: Verb; look: Look }>();
  const [asked, setAsked] = useState<Verb>();
  const press = (verb: Verb) => {
    setAsked(verb);
    ask.mutate({ ...scope.params, action: verb, ...which }, { onSuccess: (look) => setFound({ verb, look }), onError: refused });
  };
  const kindOf = (index: number): ButtonKind => (main && index === 0 ? "primary" : "secondary");
  const buttons = verbs.map((verb, index) => <Button key={verb} kind={kindOf(index)} working={ask.isPending && asked === verb} onClick={() => press(verb)}>{count === undefined ? DOES[verb].button : `${DOES[verb].button} ${say.count(count)}`}</Button>);
  return (
    <>
      {main === "last" ? buttons.toReversed() : buttons}
      {found && <Suspense><AskMany key={found.look.id} {...found} onClose={(did) => { setFound(undefined); if (did) onDone?.(); }} /></Suspense>}
    </>
  );
}
