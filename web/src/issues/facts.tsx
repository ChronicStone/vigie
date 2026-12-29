import { shortRelease } from "../../../server/lib/short-release.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { cellsOf } from "@web/lib/cells.ts";
import { Go } from "@web/lib/go.tsx";
import { ago, at, count, lowerFirst, times } from "@web/lib/say.ts";
import type { Address } from "@web/lib/subject.ts";
import { Icon, Squares, Tag, type Figure, type FigureToCome } from "../kit/index.ts";
import css from "./issues.module.css";
import { beganWith } from "./brief.ts";

/** Work that waits behind it: how much, of what, and where it is read. */
export type Held = { n: number; says: string; to: Address };
/** As many squares as the end of its cell has room for on one line, on a page of 1000 px and after three digits. */
const ROOM = 8;
const squares = (n: number, tone: "bad" | "good", says: string) => <Squares of={Array<typeof tone>(cellsOf([n], ROOM)(n)).fill(tone)} says={says} />;

/** Where it broke, how often, since when, and what it holds up. `seen` is not in what was shared before it was kept. `held`: a word alone is what waits, as it was called the last time, and how much is still to come. */
export function factsOf(issue: Omit<IssuePage, "seen"> & Partial<Pick<IssuePage, "seen">>, held?: Held | string): (Figure | FigureToCome)[] {
  const last = issue.latest[0]?.version;
  return [
    { id: "where", label: "Culprit", value: issue.work, as: "operation" },
    { id: "errors", label: "Errors", value: count(issue.errors) },
    ...(issue.seen ? [{ id: "first", label: "First seen", value: at(issue.seen.first) }, { id: "last", label: "Last seen", value: ago(issue.seen.last) }] : []),
    ...(last ? [{ id: "release", label: "Release", value: shortRelease(last), as: "release" as const }] : []),
    ...(typeof held === "string" ? [{ id: "held", label: held, beside: true as const }] : held ? [{ id: "held", label: held.says, value: count(held.n), tone: "bad" as const, beside: <Go {...held.to} className={css.held} aria-label={`${count(held.n)} ${lowerFirst(held.says)}`}>{squares(held.n, "bad", `${count(held.n)} ${lowerFirst(held.says)}`)}<Icon name="chevron" size={14} /></Go> }] : []),
    ...(issue.customersHit > 0 ? [{ id: "customers", label: "Customers hit", value: count(issue.customersHit), beside: squares(issue.customersHit, "good", times(issue.customersHit, "customer")) }] : []),
  ];
}

/** It goes on: someone met it today. */
export const isActive = ({ view, seen }: Pick<IssuePage, "view"> & Partial<Pick<IssuePage, "seen">>, now: number) => view === "open" && seen !== undefined && now - seen.last < 86_400_000;

/** One word for where it stands. An open issue that is nothing special carries none. */
export function stateOf(issue: IssuePage, now: number) {
  if (issue.view === "fixed") return <Tag tone="quiet">{issue.proof?.state === "came-back" ? "Came back" : "Fixed"}</Tag>;
  if (issue.view === "expected") return <Tag tone="quiet">{`Expected: ${issue.expectedInCode ? "says your code" : (issue.muted?.reason || issue.verdict?.note || "for now")}`}</Tag>;
  if (issue.cameBackIn) return <Tag>{`Back in ${shortRelease(issue.cameBackIn)}`}</Tag>;
  const began = beganWith(issue);
  if (issue.state) return <Tag>{issue.state === "New" && began ? `New in ${shortRelease(began)}` : issue.state}</Tag>;
  if (issue.verdict?.says === "watch") return <Tag tone="quiet">Watched</Tag>;
  return isActive(issue, now) ? <Tag>Active</Tag> : null;
}
