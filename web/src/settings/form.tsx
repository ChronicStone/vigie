import { useId, type FormEvent, type ReactNode } from "react";
import { Button, CopyButton, Dialog, IconButton, Menu, Read } from "../kit/index.ts";
import css from "./form.module.css";

/** A form of Settings: labels over what is filled in, Cancel, and one white button. `more`: the items of its menu, for what is done to the thing as a whole. */
export function FormDialog({ title, mark, save, more, working, wrong, onSave, onClose, children }: { title: string; mark?: ReactNode; save: string; more?: ReactNode; working?: boolean; wrong?: string; onSave: () => void; onClose: () => void; children: ReactNode }) {
  const id = useId();
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="settings" mark={mark} title={title} more={more && <More of={title}>{more}</More>} actions={<><Button kind="quiet" onClick={onClose}>Cancel</Button><Button type="submit" form={id} kind="primary" working={working}>{save}</Button></>}>
      <form id={id} noValidate className={css.form} onSubmit={(event: FormEvent) => { event.preventDefault(); if (!working) onSave(); }}>
        {children}
        <Refused>{wrong}</Refused>
      </form>
    </Dialog>
  );
}

/** Something that is read, and done to: what it is, its facts, and its buttons. */
export function ReadDialog({ title, mark, side, more, actions, wrong, onClose, children }: { title: string; mark?: ReactNode; side?: ReactNode; more?: ReactNode; actions?: ReactNode; wrong?: string; onClose: () => void; children?: ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="settings" mark={mark} title={title} more={more && <More of={title}>{more}</More>} description={side} actions={actions}>
      <div className={css.form}>{children}<Refused>{wrong}</Refused></div>
    </Dialog>
  );
}

/** The menu of one thing: three dots. */
const More = ({ of, children }: { of: string; children: ReactNode }) => <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label={`More about ${of}`} />}>{children}</Menu>;

function Refused({ children }: { children?: string }) {
  return children ? <p className={css.refused} role="alert">{children}</p> : null;
}

/** Something to read under a label, and what is done with it. */
export function Shown({ label, code, tone, children, action }: { label: string; /** An address, an id. */ code?: boolean; tone?: "bad"; children: ReactNode; action?: ReactNode }) {
  return <div className={css.shown}><span>{label}</span><div data-code={code || undefined} data-tone={tone}><span>{children}</span>{action}</div></div>;
}
/** Something to carry to another program. */
export const Give = ({ label, as, children }: { label: string; /** A command, when the text alone does not say. */ as?: "bash"; children: string }) => <Shown label={label} code action={<CopyButton text={children}>Copy</CopyButton>}><Read as={as}>{children}</Read></Shown>;

export const Divide = () => <hr className={css.divide} />;

/** Facts under one another, a name and its value. */
export function Facts({ rows }: { rows: readonly (readonly [string, ReactNode] | false | undefined | null)[] }) {
  return <dl className={css.facts}>{rows.flatMap((row) => (row ? [<div key={row[0]}><dt>{row[0]}</dt><dd>{row[1]}</dd></div>] : []))}</dl>;
}
