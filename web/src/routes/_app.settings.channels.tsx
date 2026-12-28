import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { ChannelRow } from "@server/api/channels-page.ts";
import { channelsPageFn, tellWithFn } from "../fns/settings.ts";
import { Answer, Block, Card, Checkbox, Empty, Has, Hidden, Hole, Opens, Parts, PixelIcon, Rows, Select, Sheet, State, Tag, usePlan, type Column } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { count } from "../lib/say.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import { useDo } from "../settings/again.tsx";
import { ChannelDialog, kindOf, markOf, NewChannel } from "../settings/channel-dialog.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { startedRow, useStarted } from "../settings/started.tsx";
import { CardToCome, ToCome } from "../settings/to-come.tsx";
import { BarNew } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/channels")({ component: ChannelsPage });

type Channels = Awaited<ReturnType<typeof channelsPageFn>>;

function ChannelsPage() {
  const asked = useFn(channelsPageFn, undefined);
  const page = (data?: Channels) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** A reason that fits beside its count is said there. */
const SHORT = 16;
function stateOf({ kind, sent, refused, unreadable }: ChannelRow, canMail: boolean) {
  if (!refused && !unreadable) return { state: `${count(sent)} sent` };
  const why = unreadable ? UNREADABLE : kind === "email" && !canMail ? "No mail server" : refused!.error.length <= SHORT ? refused!.error.replace(/\.$/, "") : "Refused";
  return { ...(refused?.waiting && { state: `${count(refused.waiting)} not sent`, tone: "bad" as const }), tag: <Tag>{why}</Tag> };
}
const isDeaf = ({ refused, unreadable }: ChannelRow) => refused !== null || unreadable;

function Page({ data }: { data: Channels | undefined }) {
  const { channels, alerts, canMail = false } = data ?? {};
  /** The id of the one that is open. "" is a new one: no channel has it. */
  const [open, setOpen] = useState<string | null>(null);
  // An agent that Vigie starts is told like any other channel. Its rules are in Triggers, not in the table below.
  const { isMine, started = isMine ? undefined : [] } = useStarted();
  const plan = usePlan("channels", data && { channels: data.channels.length, alerts: data.alerts.length }, { channels: 1, alerts: 4 });
  const more = usePlan("agents that Vigie starts", started && { n: started.length }, { n: 0 }).n;
  const bots = started ? started.map(startedRow("Agent")) : <ToCome n={more} under={40} state={64} />;
  const channel = channels?.find(({ id }) => id === open);
  const isBoth = plan.channels > 0 && plan.alerts > 0;
  // In one column, what does not get through is read before the list of all alerts.
  const isSlim = useSlim();
  const tells = isBoth && <Tells key="tells" channels={channels ?? Array.from({ length: plan.channels }, (_, i) => ({ name: `Channel ${i + 1}` }))} deaf={channels?.filter(isDeaf).map(({ name }) => name)} alerts={alerts} />;
  const week = (
    <Parts key="week" span={isBoth ? 4 : undefined}>
      <Block kind="message" title={plan.channels > 0 ? "This week" : "Channels"}>
        {!channels ? <CardToCome n={plan.channels + more} under={40} state={56} /> : channels.length + more ? <Card>{channels.map((one) => <Opens key={one.id} mark={markOf(one)} name={one.name} under={kindOf(one)} {...stateOf(one, canMail)} onOpen={() => setOpen(one.id)} />)}{bots}</Card> : <Empty>Alerts go nowhere yet</Empty>}
      </Block>
    </Parts>
  );
  return (
    <Sheet>
      <BarNew onPress={() => setOpen("")}>Add a channel</BarNew>
      {isSlim ? [week, tells] : [tells, week]}
      {open === "" && <NewChannel canMail={canMail} onClose={() => setOpen(null)} />}
      {channel && <ChannelDialog key={channel.id} channel={channel} canMail={canMail} onClose={() => setOpen(null)} />}
    </Sheet>
  );
}

/** Side by side, the names of more than these no longer fit. */
const MOST = 6;

/** Alerts down, channels across. On a phone, or with many channels, one channel at a time, chosen in its own head. */
function Tells({ channels, deaf = [], alerts }: { channels: readonly { name: string }[]; /** The names of those that let nothing through now. */ deaf?: readonly string[]; alerts: Channels["alerts"] | undefined }) {
  const isNarrow = useNarrow();
  const [picked, setPicked] = useState(channels[0]!.name);
  const save = useDo(tellWithFn);
  const isOne = channels.length > 1 && (isNarrow || channels.length > MOST);
  const shown = isOne ? [channels.find(({ name }) => name === picked) ?? channels[0]!] : channels;
  type Alert = Channels["alerts"][number];
  const columns: Column<Alert>[] = [
    { head: "Alert", width: "minmax(0, 1fr)", cell: ({ name, kind, tells }) => <span className={form.who}><PixelIcon kind={kind} plain /><span className={form.named}><b>{name}</b>{tells.every((one) => deaf.includes(one)) && <State tone="warn">Not notified</State>}</span></span> },
    ...shown.map((channel): Column<Alert> => ({
      head: channel.name,
      title: !alerts ? <Hole w={64} /> : isOne ? <Select quiet label="Channel" hideLabel options={channels.map(({ name }) => ({ value: name, label: name }))} value={channel.name} onChange={setPicked} /> : undefined,
      width: isOne ? "152px" : "minmax(72px, 116px)",
      slim: isOne ? "148px" : undefined,
      cell: ({ id, name, inCode, tells }) => {
        const on = tells.includes(channel.name);
        const says = `${name} tells ${channel.name}`;
        return inCode ? <Has on={on}>{on ? says : `${name} does not tell ${channel.name}`}</Has> : <Checkbox on={on} disabled={save.working} onChange={(next) => save.run({ alert: id, channels: next ? [...tells, channel.name] : tells.filter((one) => one !== channel.name) })}><Hidden>{says}</Hidden></Checkbox>;
      },
      waits: <Checkbox on={false} disabled onChange={() => {}}><Hidden>Not known yet</Hidden></Checkbox>,
    })),
  ];
  const own = alerts?.filter(({ inCode }) => !inCode);
  return (
    <Block span={8} kind="bell" title="Alerts" actions={<span>{alerts ? <span className={form.lit}>{count(alerts.length)}</span> : <Hole w={16} />}</span>}>
      <Rows label="Who hears what" columns={columns} band={({ inCode }) => (inCode ? "In code" : undefined)} rows={own && [...own, ...alerts!.filter(({ inCode }) => inCode)]} rowId={({ id }) => id} open={({ id }) => <Go to={`/alerts/${encodeURIComponent(id)}`} />} />
      {save.wrong && <p className={form.refused} role="alert">{save.wrong}</p>}
      {save.again}
    </Block>
  );
}
