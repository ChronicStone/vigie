import { useRef, useState } from "react";
import { Button } from "../kit/index.ts";
import css from "./ask-form.module.css";

const LENGTH = 6;
/** The six figures of the authenticator app. The last one typed sends them. */
export function CodeForm({ onSend }: { onSend: (code: string) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState("");
  const [working, setWorking] = useState(false);
  const send = async (whole: string) => {
    if (whole.length < LENGTH) {
      setWrong("Six figures");
      return input.current?.focus();
    }
    setWorking(true);
    try {
      await onSend(whole);
    } catch (error) {
      setWrong(error instanceof Error ? error.message : String(error));
      setCode("");
      input.current?.focus();
    } finally {
      setWorking(false);
    }
  };
  const type = (text: string) => {
    const next = text.replace(/\D/g, "").slice(0, LENGTH);
    setCode(next);
    setWrong("");
    if (next.length === LENGTH && !working) void send(next);
  };
  return (
    <form className={css.form} onSubmit={(event) => { event.preventDefault(); if (!working) void send(code); }}>
      <div className={css.code} data-wrong={wrong ? "" : undefined}>
        {Array.from({ length: LENGTH }, (_, i) => <i key={i} aria-hidden="true" data-next={i === Math.min(code.length, LENGTH - 1) ? "" : undefined}>{code[i]}</i>)}
        <input ref={input} aria-label="6-digit code" aria-invalid={Boolean(wrong)} autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(event) => type(event.target.value)} />
      </div>
      {wrong && <p className={css.wrong} role="alert">{wrong}</p>}
      <Button type="submit" kind="primary" working={working}>Confirm</Button>
    </form>
  );
}
