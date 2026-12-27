import { type Doer, type Principal } from "../access/types.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";

/** What someone said about an issue, an alert or a flow, so that nobody has to work it out again. */
export const VERDICTS = ["expected", "watch", "ticket", "fixed"] as const;
type VerdictWord = (typeof VERDICTS)[number];
export type Judged = "issue" | "alert" | "flow";
/** As they are stored, which is what they were called at first. */
const STORED = { issue: "problem", alert: "alert", flow: "process" } as const satisfies Record<Judged, string>;
const CALLED: Record<string, Judged> = { problem: "issue", alert: "alert", process: "flow" };
export type Verdict = { id: string; environment: string; kind: Judged; target: string; verdict: VerdictWord; note: string; until: number | null; usual: number; before: string | null; author_id: string; author_name: string; author_type: string; at: number };

/** The verdict that counts: the last one that was not undone and is not over. By "kind:target". */
export function verdictsHere(environment: string, now: number): Map<string, Verdict> {
  const rows = readable().query<Verdict, [string, number]>("SELECT * FROM verdicts WHERE environment = ? AND undone_at IS NULL AND (until IS NULL OR until > ?) ORDER BY at, id").all(environment, now);
  return new Map(rows.map((row) => [`${CALLED[row.kind]}:${row.target}`, { ...row, kind: CALLED[row.kind]! }]));
}

/** What was said last and not taken back, over or not. */
export const lastVerdict = (environment: string, kind: Judged, target: string) =>
  readable().query<Verdict, [string, string, string]>("SELECT * FROM verdicts WHERE environment = ? AND kind = ? AND target = ? AND undone_at IS NULL ORDER BY at DESC, id DESC LIMIT 1").get(environment, STORED[kind], target) ?? undefined;

const TIMES = 3;
const FEWEST = 10;
/** Something expected is worth a look again when it happens three times more than when it was judged. */
export const worseThanUsual = ({ usual }: Pick<Verdict, "usual">, perDay: number) => perDay > usual * TIMES && perDay - usual >= FEWEST;

type Author = { type: "person" | "agent" | "service"; id: string; name: string; for: string | null };
function authorOf({ name, access: { principal } }: Doer): Author {
  const by: Principal = principal;
  switch (by.type) {
    case "local":
      return { type: "person", id: "local", name, for: null };
    case "person":
      return { type: "person", id: by.userId, name, for: null };
    case "agent":
      return { type: "agent", id: by.grantId, name, for: by.userId };
    case "service":
      return { type: "service", id: by.tokenId, name, for: null };
  }
}

type NewVerdict = { project: string; environment: string; kind: Judged; target: string; verdict: VerdictWord; note: string; until: number | null; usual: number; before: string | null };
export function saveVerdict(said: NewVerdict, by: Doer, now: number) {
  const id = crypto.randomUUID();
  const author = authorOf(by);
  db.query("INSERT INTO verdicts (id, project_id, environment, kind, target, verdict, note, until, usual, before, author_type, author_id, author_name, on_behalf_of, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
    id, said.project, said.environment, STORED[said.kind], said.target, said.verdict, said.note, said.until, said.usual, said.before, author.type, author.id, author.name, author.for, now,
  );
  return id;
}

export const undoVerdict = (id: string, by: Doer, now: number) => void db.query("UPDATE verdicts SET undone_at = ?, undone_by = ? WHERE id = ?").run(now, authorOf(by).name, id);
export const SPOKEN: Record<VerdictWord, string> = { expected: "expected", watch: "being watched", ticket: "in a ticket", fixed: "fixed" };
