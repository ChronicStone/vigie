import { useRef, useState, type HTMLInputAutoCompleteAttribute, type ReactNode } from "react";
import { Button, Field } from "../kit/index.ts";
import css from "./ask-form.module.css";

export interface Asked {
  name: string;
  label: string;
  type?: "text" | "email" | "password";
  complete: HTMLInputAutoCompleteAttribute;
  /** Known already, so it is shown and not typed. */
  fixed?: string;
  hint?: ReactNode;
  mono?: boolean;
  /** Says what is wrong with what was typed. */
  check?: (value: string) => string | undefined;
}

export const isEmail = (value: string) => (/^\S+@\S+\.\S+$/.test(value) ? undefined : "An e-mail address");
export const isPassword = (value: string) => (value.length >= 10 ? undefined : "At least 10 characters");
const isFilled = (value: string) => (value.trim() ? undefined : "Fill this in");

/** A few fields and the one thing they do. Pressing the button checks them, and what is wrong is said on the field itself. */
export function AskForm({ fields, action, primary = true, blame, onSend }: { fields: readonly Asked[]; action: string; primary?: boolean; /** The field a refusal of the server is about. The last one when left out. */ blame?: string; onSend: (values: Record<string, string>) => Promise<void> }) {
  const form = useRef<HTMLFormElement>(null);
  const [wrong, setWrong] = useState<Record<string, string | undefined>>({});
  const [working, setWorking] = useState(false);
  const point = (at: string) => form.current?.querySelector<HTMLInputElement>(`[name="${at}"]`)?.focus();
  const send = async () => {
    const typed = new FormData(form.current!);
    const values = Object.fromEntries(fields.map(({ name, fixed }) => [name, fixed ?? String(typed.get(name) ?? "")]));
    const found = Object.fromEntries(fields.map(({ name, check = isFilled }) => [name, check(values[name]!)]));
    setWrong(found);
    const first = fields.find(({ name }) => found[name]);
    if (first) return point(first.name);
    setWorking(true);
    try {
      await onSend(values);
    } catch (error) {
      const at = blame ?? fields.at(-1)!.name;
      setWrong({ [at]: error instanceof Error ? error.message : String(error) });
      point(at);
    } finally {
      setWorking(false);
    }
  };
  return (
    <form ref={form} className={css.form} noValidate onSubmit={(event) => { event.preventDefault(); if (!working) void send(); }}>
      {fields.map(({ name, label, type = "text", complete, fixed, hint, mono }, index) => (
        <Field key={name} name={name} label={label} type={type} autoComplete={complete} defaultValue={fixed} readOnly={fixed !== undefined} hint={hint} error={wrong[name]} mono={mono} autoFocus={index === fields.findIndex((field) => field.fixed === undefined)} spellCheck={false} autoCapitalize="none" onChange={() => wrong[name] && setWrong((now) => ({ ...now, [name]: undefined }))} />
      ))}
      <Button type="submit" kind={primary ? "primary" : "secondary"} working={working}>{action}</Button>
    </form>
  );
}
