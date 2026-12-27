import { Dialog } from "@base-ui/react/dialog";
import { fetchServerSentEvents, useChat } from "@tanstack/ai-react";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Code, Field, IconButton, PixelIcon, type Kind } from "../kit/index.ts";
import { useLayer } from "../kit/kit.tsx";
import { Go } from "../shell/go.tsx";
import { askedOf, partsOf, type Part, type Said } from "./answer.ts";
import css from "./panel.module.css";
import { newId } from "@web/lib/id.ts";

const STARTS = ["What needs someone now?", "What changed since yesterday?", "Explain this page"];
/** What each tool of an agent is for, in a word, and the shape of what it reads. */
const TOOLS: Record<string, [string, Kind]> = { now: ["What needs someone", "alert"], find: ["Find", "find"], open: ["Open", "file"], compare: ["Compare", "chart"], describe: ["What is known", "boards"], query: ["Count", "chart"], sql: ["SQL", "database"], search_tools: ["Look for a tool", "find"], run_tool: ["Read", "file"] };
const LANGS = ["ts", "sql", "json", "bash"] as const;

/** Ask Vigie: a model that reads with the tools of an agent, under the rights of the person who asks. It lies over the rail, and the page beside it stays in use. */
export default function AskPanel({ asked, open, onClose }: { /** A question that came with the way here. */ asked: { question?: string }; open: boolean; onClose: () => void }) {
  const layer = useLayer();
  const here = useLocation({ select: (location) => location.href });
  const [text, setText] = useState("");
  const [thread] = useState(() => newId());
  const { messages, sendMessage, isLoading, error, stop, clear } = useChat({ connection: fetchServerSentEvents("/api/ai/chat"), threadId: thread, forwardedProps: { context: here } });
  const scroll = useRef<HTMLDivElement>(null);
  const [follows, setFollows] = useState(true);
  // The end stays in view while it is written, until the reader scrolls up.
  useEffect(() => { if (follows && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight; }, [messages, follows]);
  const ask = (question: string) => {
    if (!question.trim() || isLoading) return;
    setText("");
    setFollows(true);
    void sendMessage(question.trim());
  };
  const now = useEffectEvent(ask);
  useEffect(() => { if (asked.question) now(asked.question); }, [asked]);
  const send = (event: FormEvent) => { event.preventDefault(); ask(text); };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(text); } };
  const last = messages.at(-1);
  const waits = isLoading && !(last?.role === "assistant" && last.parts.at(-1)?.type === "text");
  return (
    <Dialog.Root open={open} onOpenChange={(next) => { if (!next) onClose(); }} modal={false} disablePointerDismissal>
      <Dialog.Portal container={layer} keepMounted>
        <Dialog.Popup className={css.panel}>
          <header className={css.head}>
            <PixelIcon kind="agent" />
            <Dialog.Title className={css.title}>Ask Vigie</Dialog.Title>
            <span className={css.space} />
            {messages.length > 0 && <Button kind="quiet" onClick={() => { stop(); clear(); }}>New</Button>}
            <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />
          </header>
          <div ref={scroll} className={css.talk} onScroll={({ currentTarget: at }) => setFollows(at.scrollHeight - at.scrollTop - at.clientHeight < 40)} aria-live="polite">
            {messages.length === 0 && <div className={css.starts}>{STARTS.map((question) => <button key={question} type="button" onClick={() => ask(question)}>{question}</button>)}</div>}
            {messages.map(({ id, role, parts }) => (
              <div key={id} className={css.turn} data-who={role}>
                {parts.map((part, index) => {
                  if (part.type === "text") return role === "user" ? <p key={index}>{part.content}</p> : <Answer key={index}>{part.content}</Answer>;
                  if (part.type !== "tool-call") return null;
                  const [name, kind] = TOOLS[part.name] ?? [part.name.replaceAll("_", " "), "file" as const];
                  const asked = askedOf(part.arguments);
                  return <span key={index} className={css.read}><PixelIcon kind={kind} size={12.6} plain />{name}<span title={asked}>{asked}</span></span>;
                })}
              </div>
            ))}
            {waits && <p className={css.waits} role="status">Reading</p>}
            {error && <p className={css.wrong} role="alert">{error.message.replace(/^(.*?\d{3}\||\d{3} )/, "")}</p>}
          </div>
          <form className={css.ask} onSubmit={send}>
            <Field label="Your question" hideLabel lines={2} placeholder="Ask about this app" autoFocus value={text} onValueChange={(next: string) => setText(next)} onKeyDown={onKeyDown} />
            {isLoading ? <Button onClick={() => stop()}>Stop</Button> : <Button type="submit" kind="primary">Ask</Button>}
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const Words = ({ said }: { said: readonly Said[] }) => said.map((one, index) => (one.kind === "link" ? <Go key={index} to={one.to}>{one.text}</Go> : one.kind === "strong" ? <b key={index}>{one.text}</b> : one.kind === "code" ? <code key={index}>{one.text}</code> : one.text));

function Answer({ children }: { children: string }) {
  return partsOf(children, location.origin).map((part, index) => <Piece key={index} part={part} />);
}

function Piece({ part }: { part: Part }) {
  if (part.kind === "code") return <div className={css.code}><Code lang={LANGS.find((lang) => lang === part.lang || (lang === "ts" && /^(js|typescript|javascript)$/.test(part.lang)) || (lang === "bash" && /^(sh|shell)$/.test(part.lang))) ?? "text"}>{part.text}</Code></div>;
  if (part.kind === "title") return <h3><Words said={part.said} /></h3>;
  if (part.kind === "text") return <p><Words said={part.said} /></p>;
  const items = part.items.map((said, index) => <li key={index}><Words said={said} /></li>);
  return part.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
}
