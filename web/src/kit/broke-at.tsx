import { useState } from "react";
import { Hole, usePlan } from "./arrive.tsx";
import { IconButton } from "./button.tsx";
import css from "./broke-at.module.css";
import { breaking, Code } from "./code.tsx";
import type { Lang } from "./highlighter.ts";

/** One step of a stack. `own`: the code of the app, and not of a library. */
export interface Frame { fn: string; file: string; line: number; own: boolean }
interface CodeAround { /** The number of its first line. */ from: number; hit: number; text: string }

const langOf = (file: string): Lang | "text" => (/\.[cm]?[jt]sx?$/.test(file) ? "ts" : "text");
/** Where the app's own code gave way: the file and its line, the source around it when it is known, and the other frames in place, those of libraries quieter. */
export function BrokeAt({ frames, code, onCopy, asLine }: { /** One more line under what happened, on the two columns of its fields. */ asLine?: boolean; /** The nearest first. Left out: they are on their way. */ frames?: readonly Frame[]; /** undefined: on its way. null: Vigie does not have it. */ code?: CodeAround | null; /** Left out: what is around it has it. */ onCopy?: () => void }) {
  const [isOpen, setOpen] = useState(false);
  const plan = usePlan("broke at", frames && { others: frames.length > 1 }, { others: true });
  const broke = frames?.find(({ own }) => own);
  if (frames && !broke) return null;
  const others = (frames?.length ?? 1) - 1;
  return (
    <section data-piece="broke-at" data-line={asLine || undefined} className={css.broke} aria-label="Broke at">
      <header>
        <h3>Broke at</h3>{broke ? <File of={broke} /> : <code><Hole w={260} /></code>}
        {others > 0 && <button type="button" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>{isOpen ? "Fewer frames" : `${others} more ${others === 1 ? "frame" : "frames"}`}</button>}
        {!frames && plan.others && <button type="button" disabled aria-label="Frames"><Hole w={88} /></button>}
        {onCopy && <IconButton kind="quiet" icon="copy" label="Copy the stack" onClick={onCopy} />}
      </header>
      {code !== null && <Code lang={langOf(broke?.file ?? "")} from={code?.from ?? (broke ? broke.line - 1 : undefined)} hit={code?.hit} waiting={code ? undefined : 3}>{code?.text}</Code>}
      {isOpen && frames && <ol>{frames.map((frame, i) => <li key={i} data-own={frame.own || undefined} aria-current={frame === broke || undefined}><span data-ink={frame.own ? "code-function" : "code-comment"}>{frame.fn || "(no name)"}</span><File of={frame} wraps /></li>)}</ol>}
    </section>
  );
}
function File({ of: { file, line, own }, wraps }: { of: Frame; wraps?: boolean }) {
  const at = file.lastIndexOf("/") + 1;
  // Its last folder tells it from another file of that name. The whole path is under the pointer, and in the frames.
  return <code title={`${file}:${line}`}><span data-ink={wraps && "code-comment"}>{wraps ? breaking(file.slice(0, at)) : file.slice(file.lastIndexOf("/", at - 2) + 1, at)}</span><b data-ink={own ? "code-file" : "code-comment"}>{file.slice(at)}</b>{line > 0 && <>:<i>{line}</i></>}</code>;
}
