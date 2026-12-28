import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import type { ChannelRow } from "@server/api/channels-page.ts";
import { channelsPageFn, tellWithFn } from "../fns/settings.ts";
import { Answer, Button, Card, Checkbox, Hidden, Hole, Nothing, Opens, CardPart, Cards, Rows, Select, usePlan, type Column } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { count } from "../lib/say.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import { useDo } from "../settings/again.tsx";
import { ChannelDialog, kindOf, markOf, NewChannel } from "../settings/channel-dialog.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { startedRow, useStarted } from "../settings/started.tsx";
import { CardToCome, ToCome } from "../settings/to-come.tsx";

export const Route = createFileRoute("/_app/settings/channels")({ component: ChannelsPage });

type Channels = Awaited<ReturnType<typeof channelsPageFn>>;

function ChannelsPage() {
  const asked = useFn(channelsPageFn, undefined);
  const page = (data?: Channels) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** A reason that fits on the row is said there. */
const SHORT = 32;
function stateOf({ kind, sent, refused, unreadable }: ChannelRow, canMail: boolean) {
  if (unreadable) return { state: refused?.waiting ? `${UNREADABLE}, ${count(refused.waiting)} not sent` : UNREADABLE, tone: "bad" as const };
  if (!refused) return { state: `${count(sent)} this week` };
  const why = kind === "email" && !canMail ? "No mail server" : refused.error.length <= SHORT ? refused.error.replace(/\.$/, "") : "Refused";
  return { state: refused.waiting ? `${why}, ${count(refused.waiting)} not sent` : why, tone: "bad" as const };
}

function Page({ data }: { data: Channels | undefined }) {
  const { channels, alerts, canMail = false } = data ?? {};
  /** The id of the one that is open. "" is a new one: no channel has it. */
  const [open, setOpen] = useState<string | null>(null);
  // An agent that Vigie starts is told like any other channel. Its rules are in Triggers, not in the table below.
  const { isMine, started = isMine ? undefined : [] } = useStarted();
  const plan = usePlan("channels", data && { channels: data.channels.length, alerts: data.alerts.length }, { channels: 1, alerts: 4 });
  const more = usePlan("agents that Vigie starts", started && { n: started.length }, { n: 0 }).n;
  const bots = started ? started.map(startedRow) : <ToCome n={more} side={40} state={64} />;
  const channel = channels?.find(({ id }) => id === open);
  const add = () => setOpen("");
  return (
    <Cards>
      <CardPart title="Channels" act={<Button kind="act" onClick={add}>Add a channel</Button>}>
        {!channels ? <CardToCome n={plan.channels + more} side={40} state={88} /> : channels.length + more ? <Card>{channels.map((one) => <Opens key={one.id} mark={markOf(one)} name={one.name} side={kindOf(one)} {...stateOf(one, canMail)} onOpen={() => setOpen(one.id)} />)}{bots}</Card> : <Nothing>Alerts go nowhere yet</Nothing>}
      </CardPart>
      {plan.channels > 0 && plan.alerts > 0 && <Tells channels={channels ?? Array.from({ length: plan.channels }, (_, i) => ({ name: `Channel ${i + 1}` }))} alerts={alerts} />}
      {open === "" && <NewChannel canMail={canMail} onClose={() => setOpen(null)} />}
      {channel && <ChannelDialog key={channel.id} channel={channel} canMail={canMail} onClose={() => setOpen(null)} />}
    </Cards>
  );
}

/** Side by side, the names of more than these no longer fit. */
const MOST = 6;

/** Alerts down, channels across. On a phone, or with many channels, one channel at a time, chosen in its own head. */
function Tells({ channels, alerts }: { channels: readonly { name: string }[]; alerts: Channels["alerts"] | undefined }) {
  const isNarrow = useNarrow();
  const [picked, setPicked] = useState(channels[0]!.name);
  const save = useDo(tellWithFn);
  const isOne = channels.length > 1 && (isNarrow || channels.length > MOST);
  const shown = isOne ? [channels.find(({ name }) => name === picked) ?? channels[0]!] : channels;
  type Alert = Channels["alerts"][number];
  const columns: Column<Alert>[] = [
    { head: "Alert", width: "minmax(0, 1fr)", cell: ({ name, inCode }) => <span className={form.named}><b>{name}</b>{inCode && <span>In code</span>}</span> },
    ...shown.map((channel): Column<Alert> => ({
      head: channel.name,
      title: !alerts ? <Hole w={64} /> : isOne ? <Select quiet label="Channel" hideLabel options={channels.map(({ name }) => ({ value: name, label: name }))} value={channel.name} onChange={setPicked} /> : undefined,
      width: isOne ? "152px" : "116px",
      slim: isOne ? "112px" : undefined,
      mid: isOne ? "152px" : "minmax(64px, 116px)",
      align: isOne ? undefined : "center",
      cell: ({ id, name, inCode, tells }) => {
        const on = tells.includes(channel.name);
        return <Checkbox on={on} disabled={inCode || save.working} onChange={(next) => save.run({ alert: id, channels: next ? [...tells, channel.name] : tells.filter((one) => one !== channel.name) })}><Hidden>{`${name} tells ${channel.name}`}</Hidden></Checkbox>;
      },
      waits: <Checkbox on={false} disabled onChange={() => {}}><Hidden>Not known yet</Hidden></Checkbox>,
    })),
  ];
  return (
    <CardPart title="Alerts" count={alerts ? alerts.length : <Hole w={16} />}>
      <Rows label="Who hears what" size="check" columns={columns} rows={alerts} rowId={({ id }) => id} open={({ id }) => <Go to={`/alerts/${encodeURIComponent(id)}`} />} />
      {save.wrong && <p className={form.refused} role="alert">{save.wrong}</p>}
      {save.again}
    </CardPart>
  );
}
