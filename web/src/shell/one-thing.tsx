import { type ReactNode, useState } from "react";
import { type AnyFn, errorStatus, errorText, type Extra, useScoped } from "@web/lib/api.ts";
import { useStep } from "@web/lib/go.tsx";
import { Answer, type Asked, Idle } from "../kit/index.ts";
import { since } from "./nothing.tsx";

const [HALF, MONTH] = [30 * 60_000, 30 * 86_400_000];
type Said<F extends AnyFn> = Awaited<ReturnType<F>>;

/**
 * The page of one thing: a query, a route, a page of the site. With nothing in its period the thing is still there. The same question is asked of the last month,
 * and the page is drawn with that: its name, what one can do with it and all that depends on no period stand, and the rest is still.
 * `children`: the page. `one` is what the period says, `known` is what is known of it anyway: both are left out while it waits. `last`: when it was there last.
 */
export function OneThing<One, F extends AnyFn>({ of, fn, asks, last, children }: { of: Asked<One>; /** The question `of` answers, or a lighter one where nothing but the last time is read of a month. */ fn: F; asks: Extra<F>; last: (known: Said<F>) => number | undefined; children: (one: One | undefined, known: One | Said<F> | undefined) => ReactNode }) {
  const step = useStep();
  const [now] = useState(() => Date.now());
  const isIdle = of.data === undefined && errorStatus(of.error) === 404;
  const was = useScoped(fn, { ...asks, from: now - MONTH, to: now }, { enabled: isIdle, refetchInterval: false, staleTime: Infinity });
  const waiting = children(undefined, undefined);
  if (!isIdle) return <Answer of={of} waiting={waiting}>{(one) => children(one, one)}</Answer>;
  return (
    <Answer of={was} waiting={waiting}>
      {(known) => {
        const at = last(known);
        return <Idle says={errorText(of.error).replace(/\.$/, "")} last={at ? since(at) : undefined} onGo={() => at && step({ range: undefined, from: at - HALF, to: at + HALF })}>{children(undefined, known)}</Idle>;
      }}
    </Answer>
  );
}
