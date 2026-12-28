import { createFileRoute, notFound } from "@tanstack/react-router";
import type { CustomerFile } from "@server/api/customer.ts";
import { customerFileFn } from "@web/fns/customers.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { Facts, factsOf, type FactsPlan, StoryBlock } from "../customers/blocks.tsx";
import { Asked, Habits } from "../customers/read.tsx";
import { customerOf } from "../customers/words.ts";
import { StuckBlock } from "../flows/road.tsx";
import { RunRail } from "../jobs/run.tsx";
import { Answer, ButtonLink, Empty, Hole, MenuItem, ObjectHeader, Parts, Sheet, Tag, ThingMenu, usePlan, copyText } from "../kit/index.ts";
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

type Plan = { tag: boolean; under: boolean; mail: boolean; stuck: ("road" | "run")[]; wrong: boolean } & FactsPlan;
const FIRST: Plan = {
  tag: false, under: true, mail: true, stuck: [], wrong: false,
  account: ["Id", "Person", "E-mail"], people: false, keys: false, spent: false, same: false, issues: true,
};
const planOf = (file: CustomerFile): Plan => {
  const stuck = stuckOf(file);
  return {
    tag: stuck.length > 0, under: underOf(file) !== "", mail: file.email !== "", stuck: stuck.slice(0, FEW).map(({ road }) => (road ? "road" : "run")), wrong: file.troubles.length > 0, ...factsOf(file),
  };
};

/** One customer, waiting or there: what is wrong for them now and the button for it, where they were, and all that was done for them. */
function Customer({ of, id, file }: { of: Of; id: string; file?: CustomerFile }) {
  const { at, step } = useAddress(Route);
  const plan = usePlan(`one of the ${of}`, file && planOf(file), FIRST);
  const stuck = file ? stuckOf(file) : [];
  const only = at.only === "trouble";
  const wrong = plan.stuck.map((kind, i) => {
    const one = stuck[i];
    return kind === "road" ? <StuckBlock key={one?.id ?? i} nth={i} at={one?.road && { flow: one.road.process, key: one.road.key, name: one.name, to: one.to }} /> : <RunRail key={one?.id ?? i} nth={i} id={one?.run} />;
  });
  return (
    <>
      <PageName>{file?.name ?? id}</PageName>
      <ObjectHeader kind="person" tone={plan.tag && file ? "bad" : undefined} name={file?.name} mono={file && file.name === file.id} tag={plan.tag && (file ? <Tag>{saysOf(stuck)}</Tag> : <Hole w={96} as="tag" />)} menu={<More of={of} id={id} file={file} />} actions={plan.mail && (file ? <ButtonLink render={<a href={`mailto:${file.email}`} />}>Write</ButtonLink> : <Hole w={56} as="control" />)}
        facts={<Habits of={file} />}>
        {plan.under && (file ? underOf(file) : <Hole w={150} />)}
      </ObjectHeader>
      <Asked of={file} />
      <Sheet>
        <Parts span={8}>{wrong}<StoryBlock of={of} id={id} wrong={plan.wrong || only} only={only} most={at.most} onOnly={(next) => step({ only: next ? "trouble" : undefined, most: undefined })} onMore={(most) => step({ most })} /></Parts>
        <Parts span={4}><Facts of={file} title={of === "accounts" ? "Account" : "Person"} plan={plan} /></Parts>
      </Sheet>
    </>
  );
}

/** "Order 7781 waits", "3 waiting" */
const saysOf = (stuck: CustomerFile["troubles"]) => (stuck.length < 2 ? stuck[0]!.says : `${say.count(stuck.length)} ${stuck.every(({ waits }) => waits) ? "waiting" : "stuck"}`);
const underOf = ({ plan, since }: CustomerFile) => [plan, since && `since ${say.month(Date.parse(since))}`].filter(Boolean).join(", ");

function More({ of, id, file }: { of: Of; id: string; file?: CustomerFile }) {
  const go = useGo();
  return (
    <ThingMenu of={customerOf({ of, id })} isOpen kind="secondary">
      <MenuItem icon="traces" onSelect={() => go("/traces", { is: "all", q: `customer:${JSON.stringify(file?.account?.name ?? file?.name ?? id)}` })}>Their traces</MenuItem>
      <MenuItem icon="copy" onSelect={() => copyText(id)}>Copy id</MenuItem>
    </ThingMenu>
  );
}
