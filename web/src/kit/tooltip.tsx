import { useRender } from "@base-ui/react/use-render";
import { useEffect, useState, type FocusEvent, type PointerEvent, type ReactElement, type ReactNode } from "react";
import { nameIn } from "./ident.tsx";
import { usePopups } from "./later.ts";
import css from "./tooltip.module.css";

const DELAY = 350;

/** Names what is under the pointer. A screen reader does not read it: the control inside needs its own label. It only looks at that control, which stays the one it was. */
export function Tooltip({ content, shortcut, children }: { content: ReactNode; shortcut?: string; children: ReactElement }) {
  const parts = usePopups();
  const [on, setOn] = useState<HTMLElement | null>(null);
  const [hovered, setHovered] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!hovered) return;
    const later = setTimeout(() => setOn(hovered), DELAY);
    return () => clearTimeout(later);
  }, [hovered]);
  const leave = () => { setHovered(null); setOn(null); };
  const named = useRender({
    render: children,
    props: {
      onPointerEnter: ({ pointerType, currentTarget }: PointerEvent<HTMLElement>) => { if (pointerType === "mouse") setHovered(currentTarget); },
      onPointerLeave: leave, onPointerDown: leave, onBlur: leave, onKeyDown: leave,
      onFocus: ({ currentTarget }: FocusEvent<HTMLElement>) => { if (currentTarget.matches(":focus-visible")) setOn(currentTarget); },
    },
  });
  return <>{named}{parts && on && <parts.Tooltip over={on} shortcut={shortcut}>{content}</parts.Tooltip>}</>;
}

/** Figures in a tooltip: the moment or the thing on top, then one line per fact. */
export function Facts({ title, aside, facts }: { title: ReactNode; aside?: ReactNode; facts: { label: string; value: ReactNode; faint?: boolean }[] }) {
  return (
    <dl className={css.facts}>
      <div>
        <dt className={css.title}>{nameIn(title)}</dt>
        <dd className={css.faint}>{nameIn(aside)}</dd>
      </div>
      {facts.map((fact) => (
        <div key={fact.label}>
          <dt>{fact.label}</dt>
          <dd className={fact.faint ? css.faint : undefined}>{nameIn(fact.value)}</dd>
        </div>
      ))}
    </dl>
  );
}
