import { Code, Hole, Ident, Read } from "../kit/index.ts";
import css from "./comment.module.css";

/** What a release did to a route, a job or an issue: "`POST /pay` fails 4.2% of the time, was 0.1%". */
export type Change = { name?: string; says: string; bad?: boolean; whole?: string; was?: string; issue?: { title: string; to: string; isNew: boolean } };
type Source = { path: string; line: number; from: number; lines: string[] };
export type Part = { title: string; to?: string; isNext?: boolean } | { changes: Change[] } | { source: Source } | { text: string };

/** A line that is bold from end to end. */
const TITLE = /^\*\*([^*]+)\*\*$/;
/** What opens a line: "**The fix holds:** its issue". */
const LEAD = /^\*\*([^*]+?)[:.]?\*\* (.+)$/;
const PLACE = /^`(.+):(\d+)`$/;
const LINK = "\\[`(?<title>[^`]+)`\\]\\((?<to>https?://[^\\s)]+)\\)";
const WORSE = new RegExp("^`(?<name>[^`]+)` (?:fails (?<fails>\\S+) of the time|asks the database (?<asks>\\S+) times a call|takes (?<takes>\\S+ m?s))(?:, was (?<was>[^:(]+?)|, new with it)(?: \\(slowest 5%\\))?(?:: " + LINK + "(?<fresh>, new)?)?$");
const NEWS = new RegExp(`^${LINK} (?:(?<back>came back)|is new, (?<times>.+))$`);
/** Vigie adds it at the end: here it is on the title. */
const RELEASE = /\s*\[Open the release in Vigie\]\((https?:\/\/[^\s)]+)\)$/;

function changeOf(line: string): Change {
  const worse = WORSE.exec(line)?.groups;
  const { title, to, fresh, back, times } = worse ?? NEWS.exec(line)?.groups ?? {};
  const issue = title && to ? { title, to, isNew: Boolean(fresh) } : undefined;
  if (worse) {
    const { name, fails, asks, takes, was } = worse;
    const [says, whole] = fails ? [`Fails ${fails}`, "Of its calls"] : asks ? [`${asks} queries`, "A call"] : [`Takes ${takes}`, "The slowest 5%"];
    return { name: name!, says, whole, bad: true, was: was ? `was ${was}` : "new", issue };
  }
  return issue ? { issue, says: back ? "Came back" : "New", bad: Boolean(back), was: times } : { says: line };
}

/** The titles, changes, paragraphs and code that server/github/words.ts writes, and nothing more of Markdown. */
export function partsOf(body: string): Part[] {
  const parts: Part[] = [];
  let fence: { mark: string; source: Source } | null = null;
  for (const line of body.replace(/<!--.*?-->/g, "").split("\n")) {
    if (fence) {
      if (line === fence.mark) { parts.push({ source: fence.source }); fence = null; } else fence.source.lines.push(line);
      continue;
    }
    const last = parts.at(-1);
    const mark = /^`{3,}/.exec(line)?.[0];
    const [, title, text] = LEAD.exec(line) ?? [];
    if (mark) {
      const [, path = "", at = "0"] = (last && "text" in last && PLACE.exec(last.text)) || [];
      if (path) parts.pop();
      // It is written with the two lines before it.
      fence = { mark, source: { path, line: Number(at), from: Math.max(1, Number(at) - 2), lines: [] } };
    } else if (line.startsWith("- ")) {
      const change = changeOf(line.slice(2));
      if (last && "changes" in last) last.changes.push(change); else parts.push({ changes: [change] });
    } else if (TITLE.test(line)) parts.push({ title: TITLE.exec(line)![1]! });
    else if (title) parts.push({ title, isNext: parts.length > 0 }, { text: text! });
    else if (line.trim()) {
      const to = RELEASE.exec(line)?.[1];
      const release = to && parts.findLast((part) => "title" in part);
      if (release && "title" in release) release.to = to;
      const rest = release ? line.replace(RELEASE, "") : line;
      if (rest) parts.push({ text: rest });
    }
  }
  return parts;
}

const INLINE = /\[(?<label>(?:[^\]`]|`[^`]*`)+)\]\((?<to>https?:\/\/[^\s)]+)\)|`(?<code>[^`]+)`/g;
function Words({ children }: { children: string }) {
  const out = [];
  let at = 0;
  for (const found of children.matchAll(INLINE)) {
    const { label, to, code } = found.groups!;
    out.push(children.slice(at, found.index), to ? <Out key={found.index} to={to}>{label!.replaceAll("`", "")}</Out> : <Read key={found.index}>{code!}</Read>);
    at = found.index + found[0].length;
  }
  return <>{out}{children.slice(at)}</>;
}
const Out = ({ to, children }: { to: string; children: string }) => <a href={to} title={children} target="_blank" rel="noreferrer">{children}</a>;

/** How many of each: what the page keeps of a comment, to wait with its height. */
export const shapeOf = (parts: readonly Part[]) => parts.map((part) => ("changes" in part ? { changes: part.changes.length } : "source" in part ? { source: part.source.lines.length } : "title" in part ? { title: part.isNext ? 2 : 1 } : { text: 1 }));
export type Shape = ReturnType<typeof shapeOf>;

/** What Vigie wrote on a pull request: its changes in rows, and the line that fails in its code. */
export const Comment = ({ parts }: { parts: readonly Part[] }) => (
  <div className={css.comment}>
    {parts.map((part, i) => {
      if ("changes" in part) return <ul key={i}>{part.changes.map((change, n) => <Row key={n} change={change} />)}</ul>;
      if ("source" in part) {
        const { path, line, from, lines } = part.source;
        return <figure key={i}>{path && <figcaption>{`${path}:${line}`}</figcaption>}<div data-fills=""><Code lang="ts" from={path ? from : undefined} hit={line}>{lines.join("\n")}</Code></div></figure>;
      }
      if ("title" in part) return <h3 key={i} data-next={part.isNext}>{part.to ? <Out to={part.to}>{part.title}</Out> : part.title}</h3>;
      return <p key={i}><Words>{part.text}</Words></p>;
    })}
  </div>
);

function Row({ change: { name, says, bad, whole, was, issue } }: { change: Change }) {
  const link = issue && <Out to={issue.to}>{issue.title}</Out>;
  if (!name && !issue) return <li data-words=""><Words>{says}</Words></li>;
  return <li data-line="">{name ? <Ident>{name}</Ident> : <span>{link}</span>}<b data-bad={bad || undefined} title={whole}>{says}</b><small>{was}</small><span>{name && link}{issue?.isNew && ", new"}</span></li>;
}

export const CommentToCome = ({ of: shape }: { of: Shape }) => (
  <div className={css.comment} data-wait="" aria-hidden="true">
    {shape.map(({ title, changes = 0, source, text }, i) => title ? <h3 key={i} data-next={title === 2 || undefined}><Hole w={208} /></h3>
      : source ? <figure key={i}><figcaption><Hole w={152} /></figcaption><div data-fills=""><Code lang="ts" waiting={source} /></div></figure>
        : text ? <p key={i}><Hole w="40%" /></p>
          : <ul key={i}>{Array.from({ length: changes }, (_, n) => <li key={n}><span><Hole w={n % 2 ? 152 : 208} /></span><b><Hole w={64} /></b><small><Hole w={56} /></small><span><Hole w={112} /></span></li>)}</ul>)}
  </div>
);
