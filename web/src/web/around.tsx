import type { VisitOnly, WebOverview } from "@server/api/web-types.ts";
import * as say from "@web/lib/say.ts";
import { notConnected, useScope } from "@web/lib/scope.ts";
import { useEffect, type ReactNode } from "react";
import { Bar, Block, Button, ButtonLink, Chip, Code, CopyButton, Empty, State } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useStep } from "../shell/go.tsx";
import { type Fact, factSaid, factsOf } from "./words.tsx";

/** Those who are on the sites at this moment, in the bar. A press shows them. */
export function HereNow({ n: now }: { /** undefined: not known yet. The page before knew it a moment ago. */ n: number | undefined }) {
  const { env, services } = useScope();
  const of = `${env} ${services}`;
  useEffect(() => { if (now !== undefined) before = { of, n: now }; }, [of, now]);
  const n = now ?? (before?.of === of ? before.n : 0);
  return n ? <BarTools><ButtonLink kind="quiet" render={<Go to="/web/visits" search={{ which: "here" }} />}><State tone="good">{`${say.count(n)} here now`}</State></ButtonLink></BarTools> : null;
}
let before: { of: string; n: number } | undefined;

/** What the page is narrowed to, each with its cross. */
export const Facts = ({ of, onOnly }: { of?: VisitOnly; onOnly: (fact: Fact, value: undefined) => void }) => factsOf(of).map(([fact, value]) => <Chip key={fact} onRemove={() => onOnly(fact, undefined)}>{factSaid(fact, value)}</Chip>);
export const Only = (props: Parameters<typeof Facts>[0]) => (factsOf(props.of).length ? <Bar><Facts {...props} /></Bar> : null);

const HALF = 30 * 60_000;
/** Nothing to count, and which nothing it is: none like this, none from this site, none in this period, or never one. */
export function NoVisit({ of, only, onAll, behind }: { of: Pick<WebOverview, "last" | "here">; only?: VisitOnly; onAll: () => void; /** The page to come. A table draws its own. */ behind?: ReactNode }) {
  const { env, services } = useScope();
  const step = useStep();
  const said = { kind: "browser" as const, behind };
  const { last, here } = of;
  if (factsOf(only).length) return <Empty {...said} action={<Button onClick={onAll}>Show all</Button>}>No visit like this</Empty>;
  if (services && !last) return <Empty {...said} action={<Button onClick={() => step({ svc: undefined })}>All sites</Button>}>{`No visit on ${services.replaceAll(",", ", ")}`}</Empty>;
  if (!last && here) return <Empty {...said} note={`${say.times(here, "person", "people")} on a first page`}>No visit yet</Empty>;
  if (!last) return <Empty {...said} action={<ButtonLink kind="primary" render={<Go to="/services/connect" />}>Connect a site</ButtonLink>}>{notConnected("site", env)}</Empty>;
  const when = say.at(last.at, "full");
  return <Empty {...said} note={`Last one ${when}, on ${last.page}`} action={<Button onClick={() => step({ range: undefined, from: last.at - HALF, to: last.at + HALF })}>{`Go to ${when}`}</Button>}>No visit in this period</Empty>;
}

const FLOW = `import { click, page, vigie } from "@vigiejs/sdk";

vigie.flow("buying", {
  follow: "visit",
  steps: {
    product: page("/products/:slug"),
    basket: { on: click("Add to basket") },
    paid: page("/thanks"),
  },
});`;
/** No flow follows a visit: the lines that make one. */
export const NoFlow = () => <Block kind="steps" title="No flow" actions={<CopyButton kind="quiet" text={FLOW} />}><Code lang="ts">{FLOW}</Code></Block>;
