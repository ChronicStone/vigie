import { Code } from "../kit/index.ts";
import css from "./comment.module.css";

type Part = { list: string[] } | { source: string } | { title: string; isNext?: boolean } | { text: string };
/** A line that is bold from end to end. */
const TITLE = /^\*\*[^*]+\*\*$/;
/** What opens a line: "**The fix holds:** its issue". */
const LEAD = /^\*\*([^*]+?)[:.]?\*\* (.+)$/;
/** The titles, paragraphs, lists and code that server/github/words.ts writes, and nothing more of Markdown. */
export function partsOf(body: string): Part[] {
  const parts: Part[] = [];
  let fence: { mark: string; lines: string[] } | null = null;
  let open = false;
  for (const line of body.replace(/<!--.*?-->/g, "").split("\n")) {
    if (fence) {
      if (line === fence.mark) { parts.push({ source: fence.lines.join("\n") }); fence = null; } else fence.lines.push(line);
      continue;
    }
    const last = open ? parts.at(-1) : undefined;
    const mark = /^`{3,}/.exec(line)?.[0];
    if (mark) fence = { mark, lines: [] };
    else if (line.startsWith("- ")) { if (last && "list" in last) last.list.push(line.slice(2)); else parts.push({ list: [line.slice(2)] }); }
    else if (TITLE.test(line)) parts.push({ title: line.slice(2, -2) });
    else if (LEAD.test(line)) { const [, title, text] = LEAD.exec(line)!; parts.push({ title: title!, isNext: parts.length > 0 }, { text: text! }); }
    else if (line.trim()) parts.push({ text: line });
    open = !mark && line.trim() !== "";
  }
  return parts;
}

const INLINE = /\*\*(?<bold>(?:[^*`]|`[^`]*`)+)\*\*|\[(?<label>(?:[^\]`]|`[^`]*`)+)\]\((?<to>https?:\/\/[^\s)]+)\)|`(?<code>[^`]+)`/g;
function Words({ children }: { children: string }) {
  const out = [];
  let at = 0;
  for (const found of children.matchAll(INLINE)) {
    const { bold, label, to, code } = found.groups!;
    out.push(children.slice(at, found.index));
    if (bold !== undefined) out.push(<b key={found.index}><Words>{bold}</Words></b>);
    else if (to !== undefined) out.push(<a key={found.index} href={to} target="_blank" rel="noreferrer"><Words>{label!}</Words></a>);
    else out.push(<code key={found.index}>{code}</code>);
    at = found.index + found[0].length;
  }
  return <>{out}{children.slice(at)}</>;
}

/** What Vigie wrote on a pull request, as it reads there. */
export function Comment({ children }: { children: string }) {
  return (
    <div className={css.comment}>
      {partsOf(children).map((part, i) => {
        if ("list" in part) return <ul key={i}>{part.list.map((line, n) => <li key={n}><span><Words>{line}</Words></span></li>)}</ul>;
        if ("source" in part) return <div key={i} className={css.source}><Code lang="ts">{part.source}</Code></div>;
        if ("title" in part) return <h3 key={i} data-next={part.isNext}><Words>{part.title}</Words></h3>;
        return <p key={i}><Words>{part.text}</Words></p>;
      })}
    </div>
  );
}
