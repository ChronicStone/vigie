import { createFileRoute, notFound } from "@tanstack/react-router";
import type { CustomerFile } from "@server/api/customer.ts";
import { customerFileFn } from "@web/fns/customers.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { z } from "@web/lib/search.ts";
import { Facts, factsOf, type FactsPlan, Stakes, StoryBlock } from "../customers/blocks.tsx";
import { Asked, Habits } from "../customers/read.tsx";
import { customerOf } from "../customers/words.ts";
import { StuckBlock } from "../flows/road.tsx";
import { RunRail } from "../jobs/run.tsx";
import { ButtonLink, Hole, MenuItem, ObjectHeader, Parts, Sheet, Tag, ThingMenu, usePlan, copyText } from "../kit/index.ts";
import { PageName } from "../shell/bar.tsx";
import { NoPage } from "../shell/no-page.tsx";
import { OneThing } from "../shell/one-thing.tsx";

type Of = "accounts" | "people";
const kindOf = (of: string) => (["accounts", "people"] as const).find((kind) => kind === of);
export const Route = createFileRoute("/_app/customers/$of/$id")({
  validateSearch: z.object({ only: z.enum(["trouble"]).optional().catch(undefined), most: z.number().int().optional().catch(undefined) }),
  beforeLoad: ({ params }) => { if (!kindOf(params.of)) throw notFound(); },
  staticData: { tools: ["period", "live"] },
  component: CustomerRoute,
  notFoundComponent: NoPage,
});

function CustomerRoute() {
  const { id, ...params } = Route.useParams();
  const of = kindOf(params.of)!;
  // No id is longer: the server says that nobody has it.
  const asked = useScoped(customerFileFn, { of, id: id.slice(0, 200) });
  return <OneThing of={asked} fn={customerFileFn} asks={{ of, id }} last={({ seen }) => seen ?? undefined}>{(one, known) => <Customer key={id} of={of} id={id} one={one} known={known} />}</OneThing>;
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
function Customer({ of, id, one, known: file }: { of: Of; id: string; /** What the period says of them. */ one?: CustomerFile; known?: CustomerFile }) {
  const { at, step } = useAddress(Route);
  const plan = usePlan(`one of the ${of}`, file && planOf(file), FIRST);
  const stuck = file ? stuckOf(file) : [];
  const only = at.only === "trouble";
  const wrong = plan.stuck.map((kind, i) => {
    const their = stuck[i];
    return kind === "road" ? <StuckBlock key={their?.id ?? i} nth={i} at={their?.road && { flow: their.road.process, key: their.road.key, name: their.name, to: their.to, in: { from: file!.start, to: file!.now } }} /> : <RunRail key={their?.id ?? i} nth={i} id={their?.run} />;
  });
  const isStuck = wrong.length > 0;
  return (
    <>
      <PageName>{file?.name ?? id}</PageName>
      <ObjectHeader kind="person" tone={plan.tag && file ? "bad" : undefined} name={file?.name} mono={file && file.name === file.id} tag={plan.tag && (file ? <Tag>{saysOf(stuck)}</Tag> : <Hole w={96} as="tag" />)} menu={<More of={of} id={id} file={file} />} actions={plan.mail && (file ? <ButtonLink render={<a href={`mailto:${file.email}`} />}>Write</ButtonLink> : <Hole w={56} as="control" />)}
        facts={<Habits of={one} />}>
        {plan.under && (file ? underOf(file) : <Hole w={150} />)}
      </ObjectHeader>
      {isStuck && <Sheet fills><Parts span={8}>{wrong}</Parts><Parts span={4}><Stakes of={file} plan={plan} /></Parts></Sheet>}
      {/* The first time, nothing says before the answer that something is stuck: what stands under it comes there, and is not pushed down. */}
      <Asked key={String(isStuck)} of={one} known={file} />
      <Sheet key={`story ${isStuck}`}>
        <Parts span={8}><StoryBlock of={of} id={id} wrong={plan.wrong || only} only={only} most={at.most} onOnly={(next) => step({ only: next ? "trouble" : undefined, most: undefined })} onMore={(most) => step({ most })} /></Parts>
        <Parts span={4}>{!isStuck && <Stakes of={file} plan={plan} />}<Facts of={file} title={of === "accounts" ? "Account" : "Person"} plan={plan} /></Parts>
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
