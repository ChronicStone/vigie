import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { changeGithubFn, githubFn } from "../fns/github.ts";
import { Answer, Block, Button, ButtonLink, Card, Empty, EmptyToCome, Opens, Parts, PixelIcon, Select, Value, usePlan, type Kind } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "../settings/again.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { ChooseRepository, ConnectGithub, type Connected, type Github, LastSaid, LostApp, NamedCode, RepositoryDialog } from "../settings/github-dialogs.tsx";
import { CardToCome, Choice } from "../settings/to-come.tsx";
import { inWords, seen } from "../settings/words.ts";

const search = z.object({ /** What went wrong on the way back from GitHub. */ problem: z.string().max(300).optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/github")({ validateSearch: search, component: GithubPage });

/** What the page has of the way to GitHub. */
const planOf = ({ connected, lost, code }: Github) => ({ repository: Boolean(connected ?? lost), connected: Boolean(connected), says: connected?.verdict ? 3 : 2, last: Boolean(connected?.last), code: Boolean(code) });

function GithubPage() {
  const asked = useFn(githubFn, undefined);
  const plan = usePlan("github", asked.data && planOf(asked.data), { repository: false, connected: false, says: 3, last: false, code: false });
  return <Answer of={asked} waiting={<Waits plan={plan} />}>{(data) => <Page data={data} />}</Answer>;
}

/** The same parts, before what they say. */
const Waits = ({ plan: { repository, connected, says, last, code } }: { plan: ReturnType<typeof planOf> }) => (
  <Parts>
    <Block kind="release" title="Repository">{repository ? <CardToCome n={1} mark={icon("release")} state={72} /> : <EmptyToCome />}</Block>
    {connected && <Block kind="branch" title={ON_PULL}><Card>{ASKS.slice(0, says).map((name) => <Value key={name} name={name}><Choice /></Value>)}</Card></Block>}
    {connected && <Block kind="message" title="Last said"><CardToCome n={last ? 1 : 0} mark={icon("message")} side={64} /></Block>}
    {code && <Block kind="file" title="Set on the server"><CardToCome n={1} mark={icon("file")} side={64} state={0} /></Block>}
  </Parts>
);

type Opened = "lost" | "connect" | "choose" | "repository" | "last" | "code";
const icon = (kind: Kind, bad = false) => <PixelIcon kind={kind} size={18} plain={!bad} bad={bad} />;

function Page({ data }: { data: Github }) {
  const { problem = "" } = useAddress(Route).at;
  const { mayChange, mayConnect, ask, app, lost, connected, code } = data;
  const [opened, setOpened] = useState<Opened | null>(problem && mayConnect && !connected ? (app ? "choose" : "connect") : null);
  const close = () => setOpened(null);
  const asks = ask.map(({ name, email }) => <ButtonLink key={email} render={<a href={`mailto:${email}`} />}>{`Ask ${name}`}</ButtonLink>)[0];
  return (
    <Parts>
      <Block kind="release" title="Repository">
        {connected ? <Card><Opens mark={icon("release", Boolean(connected.problem))} name={connected.repository} state={connected.problem ? `Shut out ${inWords(connected.problem.at)}` : "Connected"} tone={connected.problem ? "bad" : "quiet"} onOpen={() => setOpened("repository")} /></Card>
          : lost ? <Card><Opens mark={icon("release", true)} name={lost.repository ?? "GitHub"} state={UNREADABLE} tone="bad" onOpen={() => setOpened("lost")} /></Card>
            : <Empty action={mayConnect ? <Button kind="primary" onClick={() => setOpened(app ? "choose" : "connect")}>{app ? "Choose the repository" : "Connect GitHub"}</Button> : asks}>{app ? `${app.name} waits for its repository` : "GitHub is not connected"}</Empty>}
      </Block>
      {connected && <Says connected={connected} mayChange={mayChange} />}
      {connected && <Block kind="message" title="Last said">{connected.last ? <Card><Opens mark={icon("message")} name={`#${connected.last.number}`} side={connected.last.says ? "A comment" : "A check"} state={seen(connected.last.at)} onOpen={() => setOpened("last")} /></Card> : <Empty>The next release is the first</Empty>}</Block>}
      {code && <Block kind="file" title="Set on the server"><Card><Opens mark={icon("file")} name={code.name} side={code.project ?? undefined} state={code.project ? undefined : "Shown nowhere"} onOpen={() => setOpened("code")} /></Card></Block>}
      {opened === "lost" && <LostApp mayConnect={mayConnect} ask={asks} onConnect={() => setOpened("connect")} onClose={close} />}
      {opened === "connect" && <ConnectGithub problem={problem} onClose={close} />}
      {opened === "choose" && app && <ChooseRepository app={app} problem={problem} onClose={close} />}
      {opened === "repository" && connected && <RepositoryDialog github={data} connected={connected} onChoose={() => setOpened("choose")} onClose={close} />}
      {opened === "last" && connected?.last && <LastSaid last={connected.last} onClose={close} />}
      {opened === "code" && code && <NamedCode code={code} onClose={close} />}
    </Parts>
  );
}

const ON_PULL = "On a pull request";
const ASKS = ["What its release changed", "Whether its fix holds", "When something got worse"] as const;
const SAYS = [{ value: "yes", label: "Say it" }, { value: "no", label: "Say nothing" }] as const;
const FAILS = [{ value: "yes", label: "Fail its check" }, { value: "no", label: "Let it pass" }] as const;

function Says({ connected: { verdict, proof, block }, mayChange }: { connected: Connected; mayChange: boolean }) {
  const change = useDo(changeGithubFn);
  const chosen = (key: "verdict" | "proof" | "block", on: boolean, name: string, options: typeof SAYS | typeof FAILS) => (
    <Value name={name}>{mayChange ? <Select label={name} hideLabel options={options} value={on ? "yes" : "no"} onChange={(value) => change.run({ [key]: value === "yes" })} disabled={change.working} /> : <span>{options.find(({ value }) => (value === "yes") === on)!.label}</span>}</Value>
  );
  return (
    <Block kind="branch" title={ON_PULL}>
      <Card>
        {chosen("verdict", verdict, ASKS[0], SAYS)}
        {chosen("proof", proof, ASKS[1], SAYS)}
        {verdict && chosen("block", block, ASKS[2], FAILS)}
      </Card>
      {change.wrong && <p className={form.refused} role="alert">{change.wrong}</p>}
      {change.again}
    </Block>
  );
}
