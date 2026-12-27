import { Field as Base } from "@base-ui/react/field";
import type { ReactNode } from "react";
import css from "./labelled.module.css";
import { Hidden } from "./kit.tsx";

export type Labelling = {
  label: string;
  /** Say the label without drawing it, when the control already shows what it is. */
  hideLabel?: boolean;
  hint?: ReactNode;
  /** What is wrong and how to fix it. */
  error?: ReactNode;
};

/** The words around a control, tied to it: label above, hint or error below. */
export function Labelled({ label, hideLabel, hint, error, disabled, children }: Labelling & { disabled?: boolean; children: ReactNode }) {
  return (
    <Base.Root className={css.root} invalid={Boolean(error)} disabled={disabled}>
      <Base.Label className={hideLabel ? undefined : css.label}>{hideLabel ? <Hidden>{label}</Hidden> : label}</Base.Label>
      {children}
      {error ? <Base.Error match className={css.error}>{error}</Base.Error> : hint && <Base.Description className={css.hint}>{hint}</Base.Description>}
    </Base.Root>
  );
}
