import { useState } from "react";
import type { IssueRow } from "@server/api/issues.ts";
import { issueListFn } from "@web/fns/issues.ts";
import { useScoped } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { count, length, noun } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Case, Empty, Hole, Ident, Read, Tabs, Tag, usePlan } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";
import { Go } from "../shell/go.tsx";
import css from "./home.module.css";

/** They share the height of the routes beside them. */
const MOST = 4;
type Which = "inbox" | "mine" | "open";
const NONE: Record<Which, string> = { inbox: "Nothing to triage", mine: "No issue is yours", open: "No open issue" };
const MINUTE = 60_000;

/** The issues that broke last. It opens on those nobody looked at, as soon as they are enough to fill it, or else on all that are open: the new ones are first there too. While it waits it stands where it opened the last time. */
export function Issues({ still = false }: { /** Nothing will come, and it only says what it would be. */ still?: boolean }) {
  const [picked, setPicked] = useState<Which>();
  const asked = useScoped(issueListFn, {}, { enabled: !still });
  const me = useShellData().data?.me?.name;
  const rows = asked.data?.rows;
  const lists = { inbox: rows?.filter(({ group }) => group !== "quiet") ?? [], mine: rows?.filter(({ assignee }) => me !== undefined && assignee === me) ?? [], open: rows ?? [] };
  const opens = usePlan<Which>("home issues", rows && (lists.inbox.length >= MOST ? "inbox" : "open"), "inbox");
  const which = picked ?? opens;
  const shown = lists[which].slice(0, MOST);
  const counts = asked.data && { inbox: lists.inbox.length, mine: lists.mine.length || undefined, open: asked.data.counts.open };
  const waiting = <ul className={css.issues}>{Array.from({ length: MOST }, (_, i) => <Coming key={i} nth={i} />)}</ul>;
  return (
    <Block
      span={4}
      names
      title="Issues"
      tabs={<Tabs label="Issues" tabs={[{ value: "inbox", label: "Inbox", count: counts?.inbox }, { value: "mine", label: "Mine", count: counts?.mine }, { value: "open", label: "Open", count: counts?.open }]} value={which} onChange={setPicked} />}
      actions={<ButtonLink kind="quiet" render={<Go to="/issues" />}>All<span className={css.wide}> issues</span></ButtonLink>}
    >
      {still ? waiting : (
        <Answer of={asked} waiting={waiting}>
          {() => (shown.length ? <ul className={css.issues} aria-label={which === "open" ? "Open issues" : which === "mine" ? "My issues" : "Issues to triage"}>{shown.map((issue) => <One key={issue.fp} of={issue} tells={which !== "inbox"} />)}</ul> : <Empty kind="issue">{NONE[which]}</Empty>)}
        </Answer>
      )}
    </Block>
  );
}

function One({ of: { fp, title, where, state, last, n }, tells }: { of: IssueRow; /** Whether it says that it is new: in the inbox all are. */ tells: boolean }) {
  const now = useNow();
  return (
    <Case>
      <span className={css.called}><Go to={toOf({ is: "issue", id: fp }).to} data-press="" title={title}><Read as="error">{title}</Read></Go>{tells && state && <Tag>{state}</Tag>}</span>
      <time>{length(Math.max(MINUTE, Math.floor((now - last) / MINUTE) * MINUTE))}</time>
      <span className={css.where}><Ident>{where}</Ident></span>
      {n > 0 && <span className={css.many}><b>{count(n, "short")}</b> {noun(n, "event")}</span>}
    </Case>
  );
}

const Coming = ({ nth }: { nth: number }) => <Case waiting><span className={css.called}><Hole w={120 + ((nth * 47) % 70)} /></span><time><Hole w={36} /></time><span className={css.where}><Hole w={84 + ((nth * 31) % 50)} /></span><span className={css.many}><Hole w={56} /></span></Case>;
