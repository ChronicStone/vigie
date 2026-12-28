import { useState } from "react";
import type { Impact, StatusConfig, StatusDesk, UpdateState } from "@server/api/status.ts";
import { declareIncidentFn, postStatusUpdateFn, setStatusPageFn } from "@web/fns/reliability.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { at as when, clock, figure, lowerFirst } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Checkbox, Feed, FeedItem, Field, FormDialog, Hole, IconButton, Menu, MenuCheck, MenuChoice, MenuItem, MenuLine, Segmented, type Span, Tag, useCopied } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Go } from "@web/lib/go.tsx";
import css from "./status.module.css";
import { lasted, opening, SAID } from "./words.ts";
import { refused } from "../shell/refused.ts";

const told = { onError: refused };

type Untold = StatusDesk["untold"][number];
const measured = ({ alert, error, since }: Untold, now: number) => {
  const long = lasted(now - since);
  if (!alert || alert.value === null) return [error, long].filter(Boolean).join(", ");
  const value = figure(alert.value, alert.unit, "short");
  // How long the oldest has waited is how long it is late: once is enough.
  if (alert.measure === "Oldest waiting") return `oldest ${value}`;
  return `${alert.measure === "Waiting" ? `${value} waiting` : `${value} ${lowerFirst(alert.measure)}`}, ${long}`;
};
const IMPACT = { down: "critical", failing: "major", disturbed: "major", late: "minor", slow: "minor", maintenance: "maintenance" } as const satisfies Record<Untold["trouble"], Impact>;

/** It is wrong, and customers only see a red word. */
export function NotTold({ span, one, now, first, may }: { span?: Span; one: Untold; now: number; first: boolean; may: boolean }) {
  const [text, setText] = useState(() => opening(one, clock(one.since)));
  // On a phone the whole message is read before it leaves.
  const narrow = useNarrow();
  const declare = useAct(declareIncidentFn);
  const publish = () => {
    if (!text.trim()) return;
    declare.mutate({ title: `${one.name}: ${SAID[one.trouble].toLowerCase()}`, impact: IMPACT[one.trouble], monitors: [one.key], state: "investigating", message: text, ...(one.fired !== null && { firedId: one.fired }), ...(one.outage !== null && { outageId: one.outage }) }, told);
  };
  return (
    <Block span={span} kind={one.alert?.kind ?? "service"} tone="bad" title={one.name} link={one.fired === null ? undefined : <Go {...toOf({ is: "incident", id: String(one.fired) })} />} tag={<Tag>No message yet</Tag>} meta={<span className={css.wide}>{measured(one, now)}</span>}>
      {may && <form className={css.say} onSubmit={(event) => { event.preventDefault(); publish(); }}><span className={css.write}><Field label={`What customers read about ${one.name}`} hideLabel lines={narrow ? 3 : undefined} value={text} maxLength={2000} onValueChange={(next: string) => setText(next)} /></span><Button type="submit" kind={first ? "primary" : "secondary"} working={declare.isPending}>Publish</Button></form>}
    </Block>
  );
}
/** One is to come: the same frame. */
export const NotToldWaits = ({ span }: { span?: Span }) => <Block span={span} kind="service" title={<Hole w={96} />} tag={<Hole w={96} as="tag" />}><div className={css.say}><span className={css.write}><Hole w="100%" as="control" /></span><Hole w={72} as="control" /></div></Block>;
export const ToldWaits = ({ span, messages }: { span?: Span; messages: number }) => <Block span={span} kind="message" title={<Hole w={72} />} meta={<Hole w={84} />} actions={<Button disabled>It works again</Button>} ruled footer={<div className={css.more}><span className={css.write}><Hole w="100%" as="control" /></span><Hole w={72} as="control" /></div>}><Feed waiting={messages} /></Block>;

const OVER = "It works again.";
type Told = StatusDesk["told"][number];
/** What customers were told, and the next words. */
export function ToldAlready({ span, one, trouble, now, may }: { span?: Span; one: Told; /** What is still wrong with what it is about. */ trouble: Untold["trouble"] | null; now: number; may: boolean }) {
  const [text, setText] = useState("");
  const post = useAct(postStatusUpdateFn);
  const say = (state: UpdateState, message: string) => message.trim() && post.mutate({ incidentId: one.id, state, message }, { ...told, onSuccess: () => setText("") });
  const add = () => say(one.state, text);
  const first = one.updates.at(-1);
  return (
    <Block
      span={span}
      kind="message"
      tone={trouble && trouble !== "maintenance" ? "bad" : undefined}
      title={one.parts.join(", ") || one.title}
      tag={trouble && <Tag tone={trouble === "maintenance" ? "quiet" : undefined}>{SAID[trouble]}</Tag>}
      meta={first && `told ${when(first.at, "short", now)}`}
      actions={may && <Button working={post.isPending} onClick={() => say("resolved", text.trim() || OVER)}>It works again</Button>}
      ruled
      footer={may && <form className={css.more} onSubmit={(event) => { event.preventDefault(); add(); }}><span className={css.write}><Field label={`Say more about ${one.parts.join(", ") || one.title}`} hideLabel placeholder="Say more" value={text} maxLength={2000} onValueChange={(next: string) => setText(next)} /></span><Button type="submit" working={post.isPending}>Publish</Button></form>}
    >
      <Feed>{one.updates.map(({ at, author, message }, i) => <FeedItem key={at} at={when(at, "short", now)} tone={i === 0 && trouble ? "bad" : undefined} detail={author ?? undefined}>{message}</FeedItem>)}</Feed>
    </Block>
  );
}

/** What is about the whole page: who may open it, what it shows, its name. */
export function PageButtons({ desk, page, save }: { desk: StatusDesk; page: StatusDesk["page"]; save: (page: StatusConfig) => void }) {
  const publish = useAct(setStatusPageFn);
  const [asks, setAsks] = useState<"name" | "write" | null>(null);
  const [said, copy] = useCopied();
  const { isPublic, may, code } = desk;
  const address = new URL(desk.path, location.origin).toString();
  const mayPublish = may.set || (code !== null && !code.decidesPublic);
  const show = (part: "history" | "uptime" | "past") => (on: boolean) => save({ ...page, show: { ...page.show, [part]: on } });
  return (
    <>
      {(may.write || may.set || (isPublic && mayPublish)) && <Menu align="end" trigger={<IconButton icon="more" label="More" />}>
        {may.write && <MenuItem onSelect={() => setAsks("write")}>Write to customers</MenuItem>}
        {may.set && (
          <>
            <MenuItem onSelect={() => setAsks("name")}>Name and description</MenuItem>
            <MenuLine />
            <MenuCheck on={page.show.history} onChange={show("history")}>A bar for each day</MenuCheck>
            <MenuCheck on={page.show.uptime} onChange={show("uptime")}>Share of time it worked</MenuCheck>
            <MenuCheck on={page.show.past} onChange={show("past")}>What happened before</MenuCheck>
            <MenuLine />
            <MenuChoice label="Goes back" options={[{ value: "30", label: "30 days" }, { value: "60", label: "60 days" }, { value: "90", label: "90 days" }]} value={String(page.days)} onChange={(days) => save({ ...page, days: Number(days) as 30 | 60 | 90 })} />
          </>
        )}
        {isPublic && mayPublish && <><MenuLine /><MenuItem onSelect={() => publish.mutate({ public: false }, told)}>Make it private</MenuItem></>}
      </Menu>}
      {isPublic && <span className={css.wide}><Button icon={said === "Copied" ? "check" : undefined} onClick={() => copy(address)}>{said || "Copy link"}</Button></span>}
      <ButtonLink render={<a href={desk.path} target="_blank" rel="noreferrer" />}>Open the page</ButtonLink>
      {!isPublic && mayPublish && <Button working={publish.isPending} onClick={() => publish.mutate({ public: true }, told)}>Make it public</Button>}
      {asks === "name" && <Name page={page} title={desk.model.title} save={save} onClose={() => setAsks(null)} />}
      {asks === "write" && <Write parts={desk.model.components} onClose={() => setAsks(null)} />}
    </>
  );
}

function Name({ page, title, save, onClose }: { page: StatusDesk["page"]; title: string; save: (page: StatusConfig) => void; onClose: () => void }) {
  const [name, setName] = useState(page.title || title);
  const [about, setAbout] = useState(page.description);
  return (
    <FormDialog kind="browser" title="Name and description" onSave={() => { save({ ...page, title: name, description: about }); onClose(); }} onClose={onClose}>
      <Field label="Name" value={name} maxLength={80} onValueChange={(next: string) => setName(next)} />
      <Field label="Description" lines={3} value={about} maxLength={280} onValueChange={(next: string) => setAbout(next)} />
    </FormDialog>
  );
}

const HOW: { value: Impact; label: string }[] = [{ value: "minor", label: "Slower" }, { value: "major", label: "Partly down" }, { value: "critical", label: "Down" }, { value: "maintenance", label: "Planned work" }];
/** What no alert saw: a call from a customer, work that is planned. */
function Write({ parts, onClose }: { parts: StatusDesk["model"]["components"]; onClose: () => void }) {
  const declare = useAct(declareIncidentFn);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [impact, setImpact] = useState<Impact>("minor");
  const [about, setAbout] = useState<string[]>([]);
  const [errors, setErrors] = useState<{ title?: string; text?: string }>({});
  const send = () => {
    const wrong = { ...(!title.trim() && { title: "Say what is wrong" }), ...(!text.trim() && { text: "Write what customers will read" }) };
    setErrors(wrong);
    if (Object.keys(wrong).length) return;
    declare.mutate({ title, impact, monitors: about, state: impact === "maintenance" ? "scheduled" : "investigating", message: text }, { onSuccess: onClose });
  };
  return (
    <FormDialog kind="message" title="Write to customers" save="Publish" doing={{ working: declare.isPending, wrong: declare.error ? errorText(declare.error) : undefined }} onSave={send} onClose={onClose}>
      <Field label="What is wrong" value={title} error={errors.title} maxLength={120} onValueChange={(next: string) => setTitle(next)} />
      <Field label="What customers read" lines={4} value={text} error={errors.text} maxLength={2000} onValueChange={(next: string) => { setText(next); setErrors({}); }} />
      <Segmented label="How bad" options={HOW} value={impact} onChange={setImpact} />
        {parts.length > 0 && <div className={css.touches} role="group" aria-label="What it touches">{parts.map(({ key, name }) => <Checkbox key={key} on={about.includes(key)} onChange={(on) => setAbout(on ? [...about, key] : about.filter((one) => one !== key))}>{name}</Checkbox>)}</div>}
    </FormDialog>
  );
}
