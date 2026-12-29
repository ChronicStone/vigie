import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react";
import { Hole, keepTime, lastTime } from "./arrive.tsx";
import { Inked } from "./code.tsx";
import css from "./editor.module.css";

/** Where SQL is written. A plain field over the same words in their inks: typing, undo and the spelling of a phone stay those of the system. `waiting`: as tall as it was last time. */
export function Editor({ field, value, waiting = false, onChange, onRun }: { field?: RefObject<HTMLTextAreaElement | null>; value: string; waiting?: boolean; onChange: (next: string) => void; onRun?: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!waiting) keepTime("editor sql", box.current!.offsetHeight); });
  const press = (key: KeyboardEvent<HTMLTextAreaElement>) => {
    if (key.key === "Enter" && (key.metaKey || key.ctrlKey)) { key.preventDefault(); key.stopPropagation(); onRun?.(); }
    if (key.key === "Escape") key.currentTarget.blur();
  };
  if (waiting) return <div data-piece="editor" className={css.editor} data-wait="" style={{ height: lastTime("editor sql") }} aria-hidden="true"><div>{[14, 38, 27, 19].map((w) => <i key={w}><Hole w={`${w}ch`} /></i>)}</div></div>;
  return (
    <div ref={box} data-piece="editor" className={css.editor}>
      <div aria-hidden="true" data-written=""><Inked lang="sql">{value}</Inked></div>
      <textarea ref={field} aria-label="SQL" spellCheck={false} autoComplete="off" autoCapitalize="off" value={value} onChange={(event) => onChange(event.target.value)} onKeyDown={press} />
    </div>
  );
}
