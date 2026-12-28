import { fetchServerSentEvents, useChat } from "@tanstack/ai-react";
import { useLocation } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Code, type Columns, columnsOf, Field, Hidden, InTrouble, type Kind, Line, Lines, Named, Read, saidOf, SidePanel, Table, Words } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Go } from "../lib/go.tsx";
import { newId } from "../lib/id.ts";
import { askedOf, partsOf, type Part, type Said } from "./answer.ts";
import css from "./panel.module.css";

const STARTS = ["What needs someone now?", "What changed since yesterday?", "Explain this page"];
/** What each tool of an agent is for, in a word, and the shape of what it reads. */
const TOOLS: Record<string, [string, Kind]> = { now: ["What needs someone", "alert"], find: ["Find", "find"], open: ["Open", "file"], compare: ["Compare", "chart"], describe: ["What is known", "boards"], query: ["Count", "chart"], sql: ["SQL", "database"], search_tools: ["Look for a tool", "find"], run_tool: ["Read", "file"] };
const LANGS = ["ts", "sql", "json", "bash"] as const;
/** Two lines of words. */
const TO_COME = [3, 8, 5, 2, 9, 4, 6, 3, 7, 10, 4];

/** Why the server does not take a question is in its answer: "Wait a little". The library keeps nothing of it, so it is told here too. */
const orTell = (tell: (why: unknown) => void) => async (...asked: Parameters<typeof fetch>) => {
  tell(null);
  try { return await answered(await fetch(...asked)); } catch (why) { tell(why); throw why; }
};
async function answered(response: Response) {
  if (response.ok) return response;
  const { error } = (await response.json().catch(() => ({}))) as { error?: string };
  throw new Error(`${response.status}|${error ?? "The model did not answer"}`);
}

/** Ask Vigie: a model that reads with the tools of an agent, under the rights of the person who asks. The page beside it stays in use. */
export default function AskPanel({ asked, open, onClose }: { /** A question that came with the way here. */ asked: { question?: string }; open: boolean; onClose: () => void }) {
  const narrow = useNarrow();
  const here = useLocation({ select: (location) => location.href });
  const [text, setText] = useState("");
  const [thread] = useState(() => newId());
  const [why, setWhy] = useState<unknown>(null);
  const { messages, sendMessage, isLoading, error, stop, clear, reload } = useChat({ connection: fetchServerSentEvents("/api/ai/chat", { fetchClient: orTell(setWhy) as typeof fetch }), threadId: thread, forwardedProps: { context: here } });
  const ask = (question: string) => {
    if (!question.trim() || isLoading) return;
    setText("");
    void sendMessage(question.trim());
  };
  const now = useEffectEvent(ask);
  // Once the panel stands: what is sent while it is put in the page is dropped with the first try of React in development.
  useEffect(() => { const soon = setTimeout(() => { if (asked.question) now(asked.question); }); return () => clearTimeout(soon); }, [asked]);
  const send = (event: FormEvent) => { event.preventDefault(); ask(text); };
  const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); ask(text); } };
  const last = messages.at(-1);
  const waits = isLoading && !(last?.role === "assistant" && last.parts.at(-1)?.type === "text");
  const begun = messages.length > 0;
  const wrong = error && (why ?? error);
  const isAway = wrong instanceof TypeError;
  return (
    <SidePanel
      open={open} onClose={onClose} kind="agent" title="Ask Vigie" full={begun} of={String(messages.filter(({ role }) => role === "user").length)} grows={messages}
      actions={begun && <Button onClick={() => { stop(); clear(); }}>New</Button>}
      foot={
        <form className={css.ask} onSubmit={send}>
          <Field label="Your question" hideLabel lines={2} placeholder="Ask about this app" autoFocus={!narrow} value={text} onValueChange={(next: string) => setText(next)} onKeyDown={onKeyDown} />
          {isLoading ? <Button onClick={() => stop()}>Stop</Button> : <Button type="submit" kind={text.trim() ? "primary" : "secondary"}>Ask</Button>}
        </form>
      }
    >
      {!begun && <Lines label="To begin with">{STARTS.map((question) => <Line key={question} name={question} onPress={() => ask(question)} />)}</Lines>}
      <div aria-live="polite">
        {messages.map(({ id, role, parts }) => (role === "user" ? <h3 key={id} className={css.asked}>{parts.map((part) => part.type === "text" && part.content)}</h3> : (
          <div key={id} className={css.answer}>
            {runsOf(parts).map((run, at) => (typeof run === "string" ? partsOf(run, location.origin).map((part, i) => <Piece key={`${at} ${i}`} part={part} />) : (
              <Lines key={at} label="What it read" snug>{run.map(({ name, input }, i) => { const [does, kind] = TOOLS[name] ?? [name.replaceAll("_", " "), "file" as const]; return <Line key={i} name={<Named kind={kind}>{does}</Named>} figure={<Read>{askedOf(input)}</Read>} />; })}</Lines>
            )))}
          </div>
        )))}
        {waits && <p className={css.waits} role="status"><Hidden>Reading</Hidden><Words of={TO_COME} wide={7} /></p>}
      </div>
      {error && <InTrouble of={{ away: isAway, says: isAway ? undefined : (saidOf(wrong) ?? error.message), working: isLoading, retry: () => void reload() }} />}
    </SidePanel>
  );
}

type Tool = { name: string; input: string };
/** What it says, and between two answers what it read. */
function runsOf(parts: readonly { type: string; content?: unknown; name?: string; arguments?: string }[]) {
  const runs: (string | Tool[])[] = [];
  for (const { type, content, name = "", arguments: input = "" } of parts) {
    const last = runs.at(-1);
    if (type === "text" && content) runs.push(String(content));
    else if (type === "tool-call" && Array.isArray(last)) last.push({ name, input });
    else if (type === "tool-call") runs.push([{ name, input }]);
  }
  return runs;
}

const Told = ({ said }: { said: readonly Said[] }) => said.map((one, index) => (one.kind === "link" ? <Go key={index} to={one.to}><Read>{one.text}</Read></Go> : one.kind === "strong" ? <b key={index}><Read>{one.text}</Read></b> : one.kind === "code" ? <Read key={index}>{one.text}</Read> : one.text));

function Piece({ part }: { part: Part }) {
  if (part.kind === "code") return <div className={css.wide}><Code lang={LANGS.find((lang) => lang === part.lang || (lang === "ts" && /^(js|typescript|javascript)$/.test(part.lang)) || (lang === "bash" && /^(sh|shell)$/.test(part.lang))) ?? "text"}>{part.text}</Code></div>;
  if (part.kind === "table") return <Counted {...part} />;
  if (part.kind === "title") return <h4><Told said={part.said} /></h4>;
  if (part.kind === "text") return <p><Told said={part.said} /></p>;
  const items = part.items.map((said, index) => <li key={index}><Told said={said} /></li>);
  return part.ordered ? <ol>{items}</ol> : <ul>{items}</ul>;
}

type Row = { id: string; cells: Said[][] };
const row = columnsOf<Row>();
/** A table it writes: the names first, their figures at the end. Where a name has no room beside its figures it stands over them. */
function Counted({ heads, rows }: { heads: string[]; rows: Said[][][] }) {
  const leastOf = (i: number) => 28 + 8 * Math.max(heads[i]!.length, ...rows.map((cells) => cells[i]!.map(({ text }) => text).join("").length));
  const columns: Columns<Row> = heads.map((header, i) => row.display({ id: String(i), header, cell: ({ row: { original } }) => <Told said={original.cells[i]!} />, meta: i ? { width: `minmax(${leastOf(i)}px, 1fr)`, align: "end", phone: "1fr" } : { width: `minmax(${leastOf(i)}px, 2fr)`, phone: heads.length > 2 ? "over" : undefined } }));
  return <div className={css.wide}><Table fit snug label="What it counted" columns={columns} rows={rows.map((cells, i) => ({ id: String(i), cells }))} rowId={({ id }) => id} empty="Nothing" /></div>;
}
