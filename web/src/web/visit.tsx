import type { OneVisit, VisitDid, VisitLine } from "@server/api/web-types.ts";
import { oneVisitFn } from "@web/fns/web.ts";
import { useScoped } from "@web/lib/api.ts";
import { after, at, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Hole, Ident, Line, Lines, Note, Pairs, Read, Tag, usePlan } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { factRead, factSaid, stay } from "./words.tsx";

/** What the list knows of it already is there at once, and only the rest waits. */
export function VisitRail({ of, flow, end }: { /** Undefined while the list itself waits. */ of: VisitLine | undefined; flow?: string; end: string | null }) {
  const asked = useScoped(oneVisitFn, { id: of?.id ?? "", flow }, { enabled: of !== undefined });
  const page = (its: OneVisit | undefined) => <Visit of={of} its={its} end={end} />;
  return <Answer key={of?.id} of={asked} waiting={page(undefined)}>{page}</Answer>;
}

const linesOf = (visit: OneVisit) => visit.pages.map(({ did }, i) => did.length + (i === visit.pages.length - 1 && !visit.more ? 1 : 0));

function Visit({ of, its, end }: { of: VisitLine | undefined; its: OneVisit | undefined; end: string | null }) {
  const counts = usePlan("visit", its && linesOf(its), [2, 2, 1]);
  // Who came by a campaign has a line more.
  const facts = usePlan("visit facts", its && factsOf(its).flatMap((fact) => (fact ? [fact[0]] : [])), ["From", "With", "In", "Began", "Release"]);
  const { who = null, here = false, done = false, error = false } = its ?? of ?? {};
  const isBad = its ? its.failedAt !== null || error : error;
  const tag = its?.failedAt ? <Tag>{`Failed at ${its.failedAt}`}</Tag> : error ? <Tag>Met an error</Tag> : here ? <Tag tone="quiet">Here now</Tag> : done && end ? <Tag tone="quiet">{end}</Tag> : undefined;
  const pages = its?.pages ?? of?.pages.map((page) => ({ ...page, service: of.service, trace: null, did: undefined })) ?? counts.map(() => undefined);
  const last = pages.length - 1;
  return (
    <>
      <Block kind="person" tone={isBad ? "bad" : undefined} title={its || of ? (who?.name ?? "Someone") : <Hole w={96} />} tag={tag} link={who ? <Go {...toOf({ is: "person", id: who.id })} /> : undefined} actions={its ? its.issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: its.issue })} />}>Open issue</ButtonLink> : error && <Hole w={96} as="control" />}>
        {its ? <Pairs rows={factsOf(its)} /> : <Pairs waiting={facts} />}
      </Block>
      {pages.map((one, i) => {
        const waits = counts[i] ?? 1;
        if (!one) return <Block key={i} kind="browser" title={<Hole w={128} />} actions={<Hole w={32} />}>{waits > 0 && <Lines label="On a page" waiting={waits} />}</Block>;
        const { page, service, ms, bad, trace, did } = one;
        const isLast = i === last && !its?.more;
        return (
          <Block key={i} kind="browser" tone={bad ? "bad" : undefined} title={<Ident>{page}</Ident>} link={<Go {...toOf(trace ? { is: "trace", id: trace } : { is: "page", service, page })} />} actions={ms === null ? undefined : <span>{stay(ms)}</span>}>
            {did ? (did.length > 0 || isLast) && <Lines label={`On ${page}`}>{did.map((one, nth) => <Did key={nth} of={one} />)}{isLast && <Line name={its!.closed === null ? "Here now" : "Closed"} figure={its!.closed === null ? undefined : after(its!.closed)} />}</Lines> : waits > 0 && <Lines label={`On ${page}`} waiting={waits} />}
          </Block>
        );
      })}
      {(its?.more ?? 0) > 0 && <Note>{times(its!.more, "more page")}</Note>}
    </>
  );
}

/** Where from, with what: what is known, and nothing of what is not. */
const factsOf = ({ began, from, campaign, device, browser, country, release }: OneVisit) => [
  ["From", factRead("from", from ?? "")] as const,
  campaign !== "" && campaign !== from && ["Campaign", campaign] as const,
  (device || browser) !== "" && ["With", [device && factSaid("device", device), browser].filter(Boolean).join(", ")] as const,
  country !== "" && ["In", factSaid("country", country)] as const,
  ["Began", at(began, "full")] as const,
  release !== "" && ["Release", factRead("release", release)] as const,
];

/** One thing they did, or one that happened to them: what was called and how it answered, and its trace or its issue. */
function Did({ of: { at: time, kind, says, call, trace, issue } }: { of: VisitDid }) {
  const called = call && <><Read>{`${call.method} ${call.route}`}</Read> {call.status === 0 ? <Tag>Failed</Tag> : <Read as="status">{String(call.status)}</Read>}</>;
  const to = kind === "failed" && issue ? { is: "issue" as const, id: issue } : trace ? { is: "trace" as const, id: trace } : issue ? { is: "issue" as const, id: issue } : undefined;
  const said = { name: says ? <span><Read as="text">{says}</Read></span> : called, note: says ? called : undefined, figure: after(time), bad: kind === "failed" || undefined, whole: kind === "failed" || undefined };
  return to ? <Line {...said} to={to} /> : <Line {...said} />;
}
