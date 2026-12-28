import { createFileRoute } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { z } from "@web/lib/search.ts";
import { changeGithubFn, githubFn, readyToSayFn } from "../fns/github.ts";
import { Answer, Block, Button, ButtonLink, Card, Empty, EmptyToCome, Hole, Ident, Opens, Pad, Parts, PixelIcon, Rows, Select, Sheet, State, Tag, usePlan, Value, type Column, type Kind } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { useDo } from "../settings/again.tsx";
import { Comment } from "../settings/comment.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { ReadDialog } from "../settings/form.tsx";
import { ChooseRepository, ConnectGithub, type Connected, type Github, LostApp, NamedCode, RepositoryDialog } from "../settings/github-dialogs.tsx";
import { CardToCome, Choice } from "../settings/to-come.tsx";
import { counted, date, inWords, seen, when } from "../settings/words.ts";

const search = z.object({ /** What went wrong on the way back from GitHub. */ problem: z.string().max(300).optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/github")({ validateSearch: search, component: GithubPage });

/** What the page has of the way to GitHub. */
const planOf = ({ connected, lost, code }: Github) => ({ lost: Boolean(lost && !connected), connected: Boolean(connected), says: connected?.verdict ? 3 : 2, code: Boolean(code) });

function GithubPage() {
  const asked = useFn(githubFn, undefined);
  const plan = usePlan("github", asked.data && planOf(asked.data), { lost: false, connected: false, says: 3, code: false });
  return <Answer of={asked} waiting={<Waits plan={plan} />}>{(data) => <Page data={data} />}</Answer>;
}

/** The same parts, before what they say. */
const Waits = ({ plan: { lost, connected, says, code } }: { plan: ReturnType<typeof planOf> }) => (
  <Sheet>
    <Parts span={5}>
      {connected ? <Repository /> : lost ? <Block kind="release" title="Repository"><CardToCome n={1} mark={icon("release")} state={72} /></Block> : <NotConnected />}
      {connected && <Block kind="branch" title={ON_PULL}><Card>{ASKS.slice(0, says).map((name) => <Value key={name} name={name}><Choice /></Value>)}</Card></Block>}
      {code && <Block kind="file" title="Set on the server"><CardToCome n={1} mark={icon("file")} side={64} state={0} /></Block>}
    </Parts>
    {connected ? <Parts span={7}><Block kind="message" title="Last said"><EmptyToCome /></Block></Parts> : <Parts span={7}><Ready /></Parts>}
  </Sheet>
);

type Opened = "lost" | "connect" | "choose" | "repository" | "code";
const icon = (kind: Kind, bad = false) => <PixelIcon kind={kind} plain={!bad} bad={bad} />;

function Page({ data }: { data: Github }) {
  const { problem = "" } = useAddress(Route).at;
  const { mayChange, mayConnect, ask, app, lost, connected, code } = data;
  const [opened, setOpened] = useState<Opened | null>(problem && mayConnect && !connected ? (app ? "choose" : "connect") : null);
  const close = () => setOpened(null);
  const asks = ask.map(({ name, email }) => <ButtonLink key={email} render={<a href={`mailto:${email}`} />}>{`Ask ${name}`}</ButtonLink>)[0];
  return (
    <Sheet>
      <Parts span={5}>
        {connected ? <Repository of={connected} onOpen={() => setOpened("repository")} />
          : lost ? <Block tone="bad" kind="release" title="Repository"><Card><Opens mark={icon("release", true)} name={lost.repository ?? "GitHub"} state={UNREADABLE} tone="bad" onOpen={() => setOpened("lost")} /></Card></Block>
            : <NotConnected app={app?.name} action={mayConnect ? <Button kind="primary" onClick={() => setOpened(app ? "choose" : "connect")}>{app ? "Choose the repository" : "Connect GitHub"}</Button> : asks} />}
        {connected && <Says connected={connected} mayChange={mayChange} />}
        {code && <Block kind="file" title="Set on the server"><Card><Opens mark={icon("file")} name={code.name} side={code.project ?? undefined} state={code.project ? undefined : "Shown nowhere"} onOpen={() => setOpened("code")} /></Card></Block>}
      </Parts>
      {connected ? <Parts span={7}><LastSaid last={connected.last} /></Parts> : <Parts span={7}><Ready /></Parts>}
      {opened === "lost" && <LostApp mayConnect={mayConnect} ask={asks} onConnect={() => setOpened("connect")} onClose={close} />}
      {opened === "connect" && <ConnectGithub problem={problem} onClose={close} />}
      {opened === "choose" && app && <ChooseRepository app={app} problem={problem} onClose={close} />}
      {opened === "repository" && connected && <RepositoryDialog github={data} connected={connected} onChoose={() => setOpened("choose")} onClose={close} />}
      {opened === "code" && code && <NamedCode code={code} onClose={close} />}
    </Sheet>
  );
}

type Fact = readonly [name: string, says: string];
const FACT: Column<Fact>[] = [
  { head: "What", width: "120px", slim: "104px", cell: ([name]) => <span className={form.quiet}>{name}</span> },
  { head: "How", width: "minmax(0, 1fr)", cell: ([, says]) => says },
];
const MAY: readonly Fact[] = [["Vigie writes", "Checks and one comment on a pull request"], ["It reads", "The code and its commits"], ["Where", "The repositories you choose"], ["Its key", "Kept on this server, sealed"]];
/** What Vigie would do there, before it is let in. */
const NotConnected = ({ app, action }: { app?: string; action?: ReactNode }) => <Block kind="release" title="Not connected" actions={action}><Rows bare size="fact" label="What Vigie does on GitHub" columns={FACT} rows={app ? [["App", app], ...MAY] : MAY} rowId={([name]) => name} /></Block>;

type Said = Awaited<ReturnType<typeof readyToSayFn>>[number];
const TONES = { worse: "bad", fine: "good", unknown: "quiet" } as const;
const stateOf = ({ state, worse }: Said) => (state === "worse" ? `${counted(worse, "thing")} worse` : state === "fine" ? "Nothing worse" : "Too few to compare");
/** The last releases, each with the comment it would have: what connecting brings, on what is already here. */
function Ready() {
  const asked = useFn(readyToSayFn, undefined);
  const { n } = usePlan("ready to say", asked.data && { n: asked.data.length }, { n: 2 });
  const [opened, setOpened] = useState<string | null>(null);
  const said = asked.data?.find(({ version }) => version === opened);
  const columns: Column<Said>[] = [
    { head: "Release", width: "120px", slim: "minmax(0, 1fr)", cell: ({ version }) => <Ident as="text">{shortRelease(version)}</Ident> },
    { head: "Out", width: "110px", mid: "72px", slim: false, cell: ({ at }) => when(at) },
    { head: "Changed", width: "minmax(0, 1fr)", slim: "under", cell: (one) => <State tone={TONES[one.state]}><span className={form.lit}>{stateOf(one)}</span></State> },
    { head: "Comment", isBare: true, width: "148px", align: "end", waits: null, cell: ({ version }) => <Button onClick={() => setOpened(version)}>See the comment</Button> },
  ];
  const list = (rows: Said[] | undefined) => <Rows bare label="The last releases" columns={columns} rows={rows} waiting={n} rowId={({ version }) => version} />;
  return (
    <Block kind="branch" title="Ready to say">
      <Answer of={asked} waiting={n ? list(undefined) : <EmptyToCome />}>{(rows) => (rows.length ? list(rows) : <Empty>No release yet</Empty>)}</Answer>
      {said && <ReadDialog title={shortRelease(said.version)} onClose={() => setOpened(null)} actions={<Button kind="primary" onClick={() => setOpened(null)}>Done</Button>}><Comment>{said.says}</Comment></ReadDialog>}
    </Block>
  );
}

function Repository({ of, onOpen }: { of?: Connected; onOpen?: () => void }) {
  const fact = (name: string, says: string | undefined) => <Value name={<span className={form.quiet}>{name}</span>}>{says === undefined ? <Hole w={96} /> : <span className={form.lit}>{says}</span>}</Value>;
  return (
    <Block kind="release" title="Repository" tone={of?.problem ? "bad" : undefined} tag={of?.problem && <Tag tone="bad">{`Shut out ${inWords(of.problem.at)}`}</Tag>} actions={of && <ButtonLink render={<a href={of.address} target="_blank" rel="noreferrer" />}>Open</ButtonLink>}>
      <Card size="fact">
        <Opens name={of && <>{of.repository}</>} state={of && !of.problem && <State tone="good"><span className={form.lit}>Connected</span></State>} onOpen={onOpen} />
        {fact("Read by", of && (of.private ? "Who may open it" : "Anyone"))}
        {fact("Since", of && `${date(of.at)}, by ${of.by}`)}
      </Card>
    </Block>
  );
}

function LastSaid({ last }: { last: Connected["last"] }) {
  return (
    <Block kind="message" title="Last said" meta={last && `#${last.number}, ${seen(last.at)}`} actions={last && <ButtonLink render={<a href={last.address} target="_blank" rel="noreferrer" />}>Open on GitHub</ButtonLink>}>
      {!last ? <Empty>The next release is the first</Empty> : last.says ? <Pad><Comment>{last.says}</Comment></Pad> : <Empty>Only a check, no comment</Empty>}
    </Block>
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
