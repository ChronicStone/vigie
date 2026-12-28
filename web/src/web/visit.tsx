import type { OneVisit, VisitDid, VisitLine } from "@server/api/web-types.ts";
import { oneVisitFn } from "@web/fns/web.ts";
import { useScoped } from "@web/lib/api.ts";
import { after, at, read as apart, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Hole, Ident, Line, Lines, Meter, Note, Pairs, Read, Tag, usePlan } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import { factRead, factSaid, stay } from "./words.tsx";

/** What the list knows of it already is there at once, and only the rest waits. */
export function VisitRail({ of, flow, end }: { /** Undefined while the list itself waits. */ of: VisitLine | undefined; flow?: string; end: string | null }) {
  const asked = useScoped(oneVisitFn, { id: of?.id ?? "", flow }, { enabled: of !== undefined });
  const page = (its: OneVisit | undefined) => <Visit of={of} its={its} end={end} />;
  return <Answer key={of?.id} of={asked} waiting={page(undefined)}>{page}</Answer>;
}

/** Its pages, what they did there, and that it was closed. */
const linesOf = ({ pages, more }: OneVisit) => pages.reduce((sum, { did }) => sum + 1 + did.length, more ? 0 : 1);

function Visit({ of, its, end }: { of: VisitLine | undefined; its: OneVisit | undefined; end: string | null }) {
  const count = usePlan("visit", its && linesOf(its), 4);
  // Who came by a campaign has a line more.
  const facts = usePlan("visit facts", its && factsOf(its).flatMap((fact) => (fact ? [fact[0]] : [])), ["From", "With", "In", "Began", "Release"]);
  const { who = null, here = false, done = false, error = false } = its ?? of ?? {};
  const isBad = its ? its.failedAt !== null || error : error;
  const tag = its?.failedAt ? <Tag>{`Failed at ${its.failedAt}`}</Tag> : error ? <Tag>Met an error</Tag> : here ? <Tag tone="quiet">Here now</Tag> : done && end ? <Tag tone="quiet">{end}</Tag> : undefined;
  const longest = Math.max(0, ...(its?.pages ?? []).map(({ ms }) => ms ?? 0));
  return (
    <>
      <Block kind="person" tone={isBad ? "bad" : undefined} title={its || of ? (who?.name ?? "Someone") : <Hole w={96} />} tag={tag} link={who ? <Go {...toOf({ is: "person", id: who.id })} /> : undefined} actions={its ? its.issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: its.issue })} />}>Open issue</ButtonLink> : error && <Hole w={96} as="control" />}>
        {its ? <Pairs rows={factsOf(its)} /> : <Pairs waiting={facts} />}
      </Block>
      <Block kind="browser" title="Pages">
        {its ? (
          <Lines label="Pages">
            {its.pages.flatMap(({ page, service, ms, bad, trace, did }, i) => [
              <Line key={i} name={<Ident>{page}</Ident>} to={trace ? { is: "trace", id: trace } : { is: "page", service, page }} state={ms === null ? undefined : <Meter value={ms} of={longest} bad={bad} label={`On ${page}`} />} figure={ms === null ? undefined : apart(stay(ms))} />,
              ...did.map((one, nth) => <Did key={`${i} ${nth}`} of={one} />),
            ])}
            {!its.more && <Line name={its.closed === null ? "Here now" : "Closed"} figure={its.closed === null ? undefined : after(its.closed)} />}
          </Lines>
        ) : <Lines label="Pages" waiting={count} />}
      </Block>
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
