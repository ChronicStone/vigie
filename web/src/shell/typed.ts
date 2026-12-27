import { useEffect, useEffectEvent, useState } from "react";
import { useStep } from "@web/lib/go.tsx";

/**
 * The words of a search. They belong to the address a moment after the last key, and `clears` what was chosen in the old list.
 * They take the place of the last ones: a letter is not a step, or Back would undo the word letter by letter. When the address changes by itself, by Back or a link, the field follows.
 */
export function useTyped(q: string, ...clears: string[]) {
  const step = useStep();
  const [text, setText] = useState(q);
  const [seen, setSeen] = useState(q);
  const [sent, setSent] = useState<string | null>(null);
  if (seen !== q) {
    setSeen(q);
    // Our own words come back: what was typed since stays.
    if (q === sent) setSent(null);
    else setText(q);
  }
  const typed = text.trim();
  const write = useEffectEvent(() => {
    setSent(typed);
    step({ ...Object.fromEntries(clears.map((one) => [one, undefined])), q: typed || undefined }, "over");
  });
  useEffect(() => {
    if (typed === q.trim()) return;
    const later = setTimeout(write, 300);
    return () => clearTimeout(later);
  }, [typed, q]);
  return [text, setText] as const;
}
