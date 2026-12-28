import { createFileRoute } from "@tanstack/react-router";
import { createContext, use, useMemo, useState } from "react";
import type { ChannelRow } from "@server/api/channels-page.ts";
import { channelsPageFn, tellWithFn } from "../fns/settings.ts";
import { Answer, Block, Button, Checkbox, columnsOf, Hidden, Hole, IconButton, type Kind, Noted, NothingYet, Pad, Select, Sheet, type Span, Table, usePlan, Week } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { useDo } from "../settings/again.tsx";
import { ChannelDialog, iconOf, kindOf, NewChannel } from "../settings/channel-dialog.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { useStarted, type Started } from "../settings/started.tsx";
import { BarNew } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/channels")({ component: ChannelsPage });

type Channels = Awaited<ReturnType<typeof channelsPageFn>>;

function ChannelsPage() {
  const asked = useFn(channelsPageFn, undefined);
  const page = (data?: Channels) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** Where a message goes. While it waits, only what it is. */
type Way = { id: string; name: string; kind: Kind; side: string; fails?: boolean; week?: Parameters<typeof Week>[0]; open?: () => void };
const sum = (days: readonly number[]) => days.reduce((all, n) => all + n, 0);

/** A reason longer than this is read in its window. */
const SHORT = 24;
function weekOf({ kind, sent, days, refused, unreadable }: ChannelRow, canMail: boolean): Way["week"] {
  const why = unreadable ? UNREADABLE : !refused ? "" : kind === "email" && !canMail ? "No mail server" : refused.error.length <= SHORT ? refused.error.replace(/\.$/, "") : "Refused";
  if (!why) return { value: sent, says: "sent this week", days };
  const said = why.replace(/^[A-Z](?![A-Z])/, (first) => first.toLowerCase());
  return refused?.waiting ? { value: refused.waiting, says: `not sent, ${said}`, days, missed: refused.days, bad: true } : { value: sent, says: `sent, ${said}`, days, bad: true };
}
const agentWay = ({ id, name, trouble, heard, days }: Started, go: ReturnType<typeof useGo>): Way => {
  const isBad = trouble === UNREADABLE || Boolean(trouble && heard);
  return { id, name, kind: "agent", side: "Agent", fails: isBad, week: { value: sum(days), says: trouble ? `sessions, ${trouble.toLowerCase()}` : "sessions this week", days, bad: isBad }, open: () => go("/alerts/triggers/connect", { id }) };
};
/** Lines of four at most, each of them full. */
function spans(many: number): Span[] {
  const lines = Math.ceil(many / 4);
  return Array.from({ length: lines }, (_, i) => Math.ceil((many - i) / lines)).flatMap((n) => Array.from({ length: n }, () => (12 / n) as Span));
}

function Page({ data }: { data: Channels | undefined }) {
  const { channels, alerts, canMail = false } = data ?? {};
  /** The id of the one that is open. "" is a new one: no channel has it. */
  const [open, setOpen] = useState<string | null>(null);
  const go = useGo();
  // An agent that Vigie starts is told like any other channel. Its rules are in Triggers, not in the table below.
  const { started, isComing } = useStarted();
  const told = channels?.map((one): Way => ({ id: one.id, name: one.name, kind: iconOf(one), side: kindOf(one), fails: !works(one), week: weekOf(one, canMail), open: () => setOpen(one.id) }));
  const agents = started?.map((one) => agentWay(one, go));
  const shape = (ways: Way[]) => ways.map(({ id, name, kind, side }): Way => ({ id, name, kind, side }));
  const plan = usePlan("channels", told && shape(told), [{ id: "", name: "", kind: "message", side: "" }]);
  const planned = usePlan("agents that Vigie starts", agents && shape(agents), []);
  const ways = [...(told ?? plan), ...(agents ?? (isComing ? planned : []))];
  const wide = spans(ways.length);
  const channel = channels?.find(({ id }) => id === open);
  const add = () => setOpen("");
  return (
    <Sheet>
      <BarNew onPress={add}>Add a channel</BarNew>
      {ways.map(({ id, name, kind, side, fails: isBad, week, open: press }, i) => (
        <Block key={id} span={wide[i]} kind={kind} tone={isBad ? "bad" : undefined} title={name || <Hole w={96} />} called={name || "Channel"} meta={side} actions={<IconButton kind="quiet" icon="more" label={`More about ${name}`} disabled={!press} onClick={press} />}><Week {...week} says={week?.says} /></Block>
      ))}
      {!ways.length && <Block kind="message" title="Channels"><NothingYet icon="message" action={<Button kind="primary" onClick={add}>Add a channel</Button>}>Alerts go nowhere yet</NothingYet></Block>}
      {(told ?? plan).length > 0 && alerts?.length !== 0 && <WhoHears channels={channels ?? plan.map(({ name }) => ({ name }))} alerts={alerts} />}
      {open === "" && <NewChannel canMail={canMail} onClose={() => setOpen(null)} />}
      {channel && <ChannelDialog key={channel.id} channel={channel} canMail={canMail} onClose={() => setOpen(null)} />}
    </Sheet>
  );
}

/** Side by side, the names of more than these no longer fit. */
const MOST = 6;
const [ACROSS, LAST] = [190, 222];
type Alert = Channels["alerts"][number];
type Told = Pick<ChannelRow, "name"> & Partial<ChannelRow>;
/** What the cells below need and that changes: a column made again would take the place on the page from whoever ticks with the keyboard. */
const Telling = createContext<{ channels: readonly Told[]; shown: string; show: (name: string) => void; save: Pick<ReturnType<typeof useDo<typeof tellWithFn>>, "run" | "working"> } | null>(null);
const works = ({ refused, unreadable }: Told) => !refused && !unreadable;

function AlertName({ alert: { id, name, inCode, tells } }: { alert: Alert }) {
  const { channels } = use(Telling)!;
  return <Noted side={inCode && "In code"} soon={!channels.some((one) => works(one) && tells.includes(one.name)) && "Nowhere"}><Go to={`/alerts/${encodeURIComponent(id)}`}>{name}</Go></Noted>;
}
function ChannelName({ name }: { name: string }) {
  const channel = use(Telling)!.channels.find((one) => one.name === name);
  return <b data-bad={channel && !works(channel) ? "" : undefined} title={name}>{name}</b>;
}
function WhichChannel() {
  const { channels, shown, show } = use(Telling)!;
  return <Select quiet label="Channel" hideLabel options={channels.map(({ name }) => ({ value: name, label: name }))} value={shown} onChange={show} />;
}
function Tells({ alert: { id, name, inCode, tells }, channel }: { alert: Alert; channel?: string }) {
  const { shown, save } = use(Telling)!;
  const told = channel ?? shown;
  const on = tells.includes(told);
  return <Checkbox on={on} fixed={inCode || save.working} onChange={(next) => save.run({ alert: id, channels: next ? [...tells, told] : tells.filter((one) => one !== told) })}><Hidden>{`${name} tells ${told}`}</Hidden></Checkbox>;
}

const column = columnsOf<Alert>();
const first = column.accessor("name", { header: "Alert", enableSorting: false, meta: { width: "minmax(0, 1fr)" }, cell: ({ row }) => <AlertName alert={row.original} /> });
const ONE = [first, column.display({ id: "channel", header: () => <WhichChannel />, meta: { width: "190px", phone: "134px", align: "end", waits: "figure" }, cell: ({ row }) => <Tells alert={row.original} /> })];

/** Alerts down, channels across. On a phone, or with many channels, one channel at a time, chosen in its own head. */
function WhoHears({ channels, alerts }: { channels: readonly Told[]; alerts: Channels["alerts"] | undefined }) {
  const isNarrow = useNarrow();
  const [picked, setPicked] = useState("");
  const save = useDo(tellWithFn);
  const isOne = channels.length > 1 && (isNarrow || channels.length > MOST);
  const names = JSON.stringify(channels.map(({ name }) => name));
  const columns = useMemo(() => isOne ? ONE : [first, ...(JSON.parse(names) as string[]).map((name, i, all) => column.display({ id: `tells ${name}`, header: () => <ChannelName name={name} />, meta: { width: `minmax(96px, ${i === all.length - 1 ? LAST : ACROSS}px)`, waits: "figure" }, cell: ({ row }) => <Tells alert={row.original} channel={name} /> }))], [isOne, names]);
  const shown = channels.find(({ name }) => name === picked) ?? channels[0]!;
  return (
    <Block kind="bell" title="Alerts" meta={alerts?.length}>
      <Telling value={{ channels, shown: shown.name, show: setPicked, save }}><Table label="Who hears what" fit bars columns={columns} rows={alerts} rowId={({ id }) => id} empty="No alert" /></Telling>
      {save.wrong && <Pad><p className={form.refused} role="alert">{save.wrong}</p></Pad>}
      {save.again}
    </Block>
  );
}
