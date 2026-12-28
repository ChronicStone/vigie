import { createFileRoute, notFound } from "@tanstack/react-router";
import type { CustomerFile } from "@server/api/customer.ts";
import { customerFileFn } from "@web/fns/customers.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { DayBlock, Facts, factsOf, type FactsPlan, lanesOf, StoryBlock } from "../customers/blocks.tsx";
import { type LaneToCome, toCome } from "../customers/day.tsx";
import { agoOf, customerOf, worthOf } from "../customers/words.ts";
import { StuckBlock } from "../flows/road.tsx";
import { RunRail } from "../jobs/run.tsx";
import { Answer, ButtonLink, Empty, type Figure, Figures, type FigureToCome, Hole, MenuItem, ObjectHeader, Split, Tag, ThingMenu, usePlan, copyText } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { PageName } from "../shell/bar.tsx";

type Of = "accounts" | "people";
const kindOf = (of: string) => (["accounts", "people"] as const).find((kind) => kind === of);
export const Route = createFileRoute("/_app/customers/$of/$id")({
  validateSearch: z.object({ only: z.enum(["trouble"]).optional().catch(undefined), most: z.number().int().optional().catch(undefined) }),
  beforeLoad: ({ params }) => { if (!kindOf(params.of)) throw notFound(); },
  staticData: { tools: ["period", "live"] },
  component: CustomerRoute,
});

function CustomerRoute() {
  const { id, ...params } = Route.useParams();
  const of = kindOf(params.of)!;
  const asked = useScoped(customerFileFn, { of, id });
  if (asked.error && errorStatus(asked.error) === 404) return <Empty kind="person" action={<ButtonLink render={<Go to="/customers" />}>All customers</ButtonLink>}>Nobody by this id in 30 days</Empty>;
  const page = (file?: CustomerFile) => <Customer key={id} of={of} id={id} file={file} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** What waits or gave up is wrong now. An error they met is over: the figure says it. */
const stuckOf = ({ troubles }: CustomerFile) => troubles.filter(({ kind }) => kind === "queue");
/** So many of them are said whole. All of them are in the story. */
const FEW = 3;

type Plan = { tag: boolean; under: boolean; mail: boolean; figures: FigureToCome[]; stuck: ("road" | "run")[]; lanes: LaneToCome[]; wrong: boolean } & FactsPlan;
const FIRST: Plan = {
  tag: false, under: true, mail: true, figures: ["", "Errors met", "Answers, p95", "Last seen"].map((label, i) => ({ id: String(i), label })), stuck: [], lanes: [{ name: "Requests", kind: "service", says: 0 }, { name: "Jobs", kind: "run", says: 0 }], wrong: false,
  account: ["Id", "Person", "E-mail"], people: false, keys: false, devices: true, issues: true,
};
const planOf = (file: CustomerFile): Plan => {
  const stuck = stuckOf(file);
  return {
    tag: stuck.length > 0, under: underOf(file) !== "", mail: file.email !== "", figures: figuresOf(file).map(({ id, label, note }) => ({ id, label, ...(note && { note: true as const }) })),
    stuck: stuck.slice(0, FEW).map(({ road }) => (road ? "road" : "run")), lanes: toCome(lanesOf(file)), wrong: file.troubles.length > 0, ...factsOf(file),
  };
};

/** One customer, waiting or there: what is wrong for them now and the button for it, where they were, and all that was done for them. */
function Customer({ of, id, file }: { of: Of; id: string; file?: CustomerFile }) {
  const { at, step } = useAddress(Route);
  const slim = useSlim();
  const plan = usePlan(`one of the ${of}`, file && planOf(file), FIRST);
  const stuck = file ? stuckOf(file) : [];
  const only = at.only === "trouble";
  const wrong = plan.stuck.map((kind, i) => {
    const one = stuck[i];
    return kind === "road" ? <StuckBlock key={one?.id ?? i} nth={i} at={one?.road && { flow: one.road.process, key: one.road.key, name: one.name, to: one.to }} /> : <RunRail key={one?.id ?? i} nth={i} id={one?.run} />;
  });
  const story = <StoryBlock of={of} id={id} wrong={plan.wrong || only} only={only} most={at.most} onOnly={(next) => step({ only: next ? "trouble" : undefined, most: undefined })} onMore={(most) => step({ most })} />;
  return (
    <>
      <PageName>{file?.name ?? id}</PageName>
      <ObjectHeader kind="person" tone={plan.tag && file ? "bad" : undefined} name={file?.name} mono={file && file.name === file.id} tag={plan.tag && (file ? <Tag>{saysOf(stuck)}</Tag> : <Hole w={96} as="tag" />)} menu={<More of={of} id={id} file={file} />} actions={plan.mail && (file ? <ButtonLink render={<a href={`mailto:${file.email}`} />}>Write</ButtonLink> : <Hole w={56} as="control" />)}
        facts={file ? <Figures label="This customer" figures={figuresOf(file)} /> : <Figures waiting label="This customer" figures={plan.figures} />}>
        {plan.under && (file ? underOf(file) : <Hole w={150} />)}
      </ObjectHeader>
      {/* Under a thumb what is wrong comes first, and the story, which has no end, last. */}
      <Split label="About them" rail={<>{!slim && wrong}<Facts of={file} title={of === "accounts" ? "Account" : "Person"} plan={plan} /></>}>
        {slim && wrong}
        <DayBlock of={file} waiting={plan.lanes} />
        {!slim && story}
      </Split>
      {slim && story}
    </>
  );
}

/** "Order 7781 waits", "3 waiting" */
const saysOf = (stuck: CustomerFile["troubles"]) => (stuck.length < 2 ? stuck[0]!.says : `${say.count(stuck.length)} ${stuck.every(({ waits }) => waits) ? "waiting" : "stuck"}`);
const underOf = ({ plan, since }: CustomerFile) => [plan, since && `since ${say.month(Date.parse(since))}`].filter(Boolean).join(", ");

function figuresOf({ worth, requests, lanes, errors, p95, usual, seen, isHere, now }: CustomerFile): Figure[] {
  const runs = lanes.jobs.reduce((sum, { n }) => sum + n, 0);
  return [
    worth ? { id: "worth", label: worth.label, value: worthOf(worth.value, worth.currency), note: worth.note } : requests || !runs ? { id: "requests", label: "Requests", value: say.count(requests) } : { id: "runs", label: "Runs", value: say.count(runs) },
    { id: "errors", label: "Errors met", value: say.count(errors) },
    ...(p95 !== null ? [{ id: "answers", label: "Answers, p95", ...say.read(say.length(p95)), note: usual !== null ? `usually ${say.length(usual)}` : undefined }] : []),
    { id: "seen", label: "Last seen", value: isHere ? "Now" : seen ? agoOf(seen, now) : "Never" },
  ];
}

function More({ of, id, file }: { of: Of; id: string; file?: CustomerFile }) {
  const go = useGo();
  return (
    <ThingMenu of={customerOf({ of, id })} isOpen kind="secondary">
      <MenuItem icon="traces" onSelect={() => go("/traces", { q: `customer:${JSON.stringify(file?.account?.name ?? file?.name ?? id)}` })}>Their traces</MenuItem>
      <MenuItem icon="copy" onSelect={() => copyText(id)}>Copy id</MenuItem>
    </ThingMenu>
  );
}
