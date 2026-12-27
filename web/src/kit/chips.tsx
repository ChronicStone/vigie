import { Field as Base } from "@base-ui/react/field";
import { useState } from "react";
import css from "./chips.module.css";
import { Read } from "./ident.tsx";
import { Labelled, type Labelling } from "./labelled.tsx";
import { PixelCross } from "./pixel.tsx";

const partsOf = (text: string) => text.split(/[\s,;]+/).filter(Boolean);

/** Several short values in one field: domains, addresses. A comma, a space, Enter or leaving the field ends one. Backspace takes the last one back. */
export function Chips({ values, onChange, placeholder, ...labelling }: Labelling & { values: readonly string[]; onChange: (values: string[]) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = (more: string) => { onChange([...new Set([...values, ...partsOf(more)])]); setText(""); };
  return (
    <Labelled {...labelling}>
      <span className={css.box} onPointerDown={(event) => { if (event.target === event.currentTarget) { event.preventDefault(); event.currentTarget.querySelector("input")?.focus(); } }}>
        {values.map((value) => <span key={value} className={css.chip}><Read>{value}</Read><button type="button" aria-label={`Take ${value} away`} onClick={() => onChange(values.filter((other) => other !== value))}><PixelCross size={7} /></button></span>)}
        <Base.Control
          className={css.input}
          placeholder={values.length ? undefined : placeholder}
          autoComplete="off"
          spellCheck={false}
          value={text}
          onValueChange={(next: string) => (/[\s,;]/.test(next) ? add(next) : setText(next))}
          onBlur={() => { if (text) add(text); }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && text) { event.preventDefault(); add(text); }
            if (event.key === "Backspace" && !text && values.length) onChange(values.slice(0, -1));
          }}
        />
      </span>
    </Labelled>
  );
}
