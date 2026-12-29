import type { IssuePage } from "@server/api/issues.ts";
import { Block, Button, ButtonLink, Line, Lines } from "../kit/index.ts";
import type { IssueActs } from "./act.tsx";
import { PRIORITIES } from "./priority.tsx";

/** Who has it, how much it matters, and where else it is followed. Each is changed on its own line. */
export function Handling({ issue, acts, onAsk }: { issue: IssuePage | undefined; acts: IssueActs; onAsk: (what: "give" | "priority") => void }) {
  if (!issue) return <Block kind="person" title="Handling"><Lines label="Handling" waiting={3} /></Block>;
  const { mayChange } = issue;
  const isWatched = issue.verdict?.says === "watch";
  const does = (says: string, then: () => void) => mayChange && <Button kind="quiet" disabled={acts.working} onClick={then}>{says}</Button>;
  return (
    <Block kind="person" title="Handling">
      <Lines label="Handling">
        <Line name="Owner" figure={issue.assignee ?? "Nobody"} control={issue.assignee ? does("Change", () => onAsk("give")) : does("Take it", acts.take)} />
        <Line name="Priority" figure={issue.priority ? PRIORITIES[issue.priority] : "None"} control={does(issue.priority ? "Change" : "Set", () => onAsk("priority"))} />
        {issue.view === "open" && <Line name="Watched" figure={isWatched ? "Yes" : "No"} control={isWatched ? does("Stop", acts.undo) : does("Watch it", acts.watch)} />}
        {(issue.ticket || issue.ticketReady) && <Line name="Linear" figure={issue.ticket ? "Filed" : "Not filed"} control={issue.ticket ? <ButtonLink kind="quiet" render={<a href={issue.ticket} target="_blank" rel="noreferrer" />}>Open</ButtonLink> : does("File it", acts.ticket)} />}
      </Lines>
    </Block>
  );
}
