import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { changeGithubFn, githubFn } from "../fns/github.ts";
import { Answer, Block, Button, ButtonLink, Hole, NothingYet, Pad, Parts, Select, Setting, Sheet, Thing, usePlan } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { useDo } from "../settings/again.tsx";
import { Comment, CommentToCome, partsOf, type Shape, shapeOf } from "../settings/comment.tsx";
import { UNREADABLE } from "../settings/company.ts";
import form from "../settings/form.module.css";
import { ChooseRepository, ConnectGithub, type Connected, type Github, LostApp, NamedCode, RepositoryDialog } from "../settings/github-dialogs.tsx";
import { date, inWords, seen } from "../settings/words.ts";

const search = z.object({ /** What went wrong on the way back from GitHub. */ problem: z.string().max(300).optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/github")({ validateSearch: search, component: GithubPage });

/** What the page has of the way to GitHub, and how high its last comment is. Written out: a type taken from the function would keep it, and the reader of comments, in the file of every page. */
interface Plan { connected: boolean; lost: boolean; blocks: boolean; code: boolean; last: boolean; said: Shape }
const planOf = ({ connected, lost, code }: Github): Plan => ({ connected: Boolean(connected), lost: Boolean(lost), blocks: Boolean(connected?.verdict), code: Boolean(code), last: Boolean(connected?.last), said: connected?.last?.says ? shapeOf(partsOf(connected.last.says)) : [] });
type Opened = "back" | "start" | "lost" | "repository" | "code";

function GithubPage() {
  const asked = useFn(githubFn, undefined);
  const page = (data?: Github) => <Page data={data} />;
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

function Page({ data }: { data: Github | undefined }) {
  const { problem = "" } = useAddress(Route).at;
  const plan = usePlan("github", data && planOf(data), { connected: false, lost: false, blocks: false, code: false, last: false, said: [] });
  const { mayChange = false, mayConnect = false, ask = [], app, lost, connected, code } = data ?? {};
  const [opened, setOpened] = useState<Opened | null>(problem ? "back" : null);
  const close = () => setOpened(null);
  const start = () => setOpened("start");
  const asks = ask.map(({ name, email }) => <ButtonLink key={email} render={<a href={`mailto:${email}`} />}>{`Ask ${name}`}</ButtonLink>)[0];
  // On the way back from GitHub, what went wrong is said in the window that starts again.
  const starts = opened === "start" || (opened === "back" && mayConnect && !connected);
  const repository = (
    <Block kind="release" title="Repository">
      {plan.connected ? <Thing icon="branch" name={connected?.repository} tone={connected?.problem ? "wrong" : undefined} under={connected && (connected.problem ? `Shut out ${inWords(connected.problem.at)}` : `Connected ${date(connected.at)}, by ${connected.by}`)} open={() => setOpened("repository")} />
        : plan.lost ? <Thing icon="branch" name={lost ? (lost.repository ?? "GitHub") : undefined} tone="wrong" under={UNREADABLE} open={() => setOpened("lost")} />
          : <NothingYet icon="branch" action={!data || mayConnect ? <Button kind="primary" onClick={start}>{app ? "Choose the repository" : "Connect GitHub"}</Button> : asks}>{app ? `${app.name} waits for its repository` : "GitHub is not connected"}</NothingYet>}
    </Block>
  );
  const named = plan.code && <Block kind="service" title="On the server"><Thing icon="file" name={code?.name} tone={code && !code.project ? "soon" : undefined} under={code?.project ? `Shown in ${code.project}` : "Shown in no project"} open={() => setOpened("code")} /></Block>;
  return (
    <>
      {plan.connected ? <Sheet beside><Parts><LastSaid last={connected?.last} plan={plan} /></Parts><Parts>{repository}{named}<Asks connected={connected ?? undefined} mayChange={mayChange} blocks={plan.blocks} /></Parts></Sheet>
        : <Sheet>{repository}{named}</Sheet>}
      {opened === "lost" && lost && <LostApp mayConnect={mayConnect} ask={asks} onConnect={start} onClose={close} />}
      {starts && (app ? <ChooseRepository app={app} problem={problem} onClose={close} /> : <ConnectGithub problem={problem} onClose={close} />)}
      {opened === "repository" && data && connected && <RepositoryDialog github={data} connected={connected} onChoose={start} onClose={close} />}
      {opened === "code" && code && <NamedCode code={code} onClose={close} />}
    </>
  );
}

function LastSaid({ last, plan }: { last: Connected["last"] | undefined; plan: Plan }) {
  const ago = last && seen(last.at).replace(/^(?=Now|Yes)./, (first) => first.toLowerCase());
  const open = last && <ButtonLink render={<a href={last.address} target="_blank" rel="noreferrer" />}>Open on GitHub</ButtonLink>;
  return (
    <Block kind="message" title="Last said" meta={last ? `#${last.number}, ${ago}` : undefined} actions={open}>
      {!plan.last ? <NothingYet icon="message">The next release is the first</NothingYet>
        : !plan.said.length ? <NothingYet icon="message">A check, no comment</NothingYet>
          : last?.says ? <Comment parts={partsOf(last.says)} /> : <CommentToCome of={plan.said} />}
    </Block>
  );
}

const SAYS = [{ value: "yes", label: "Say it" }, { value: "no", label: "Say nothing" }] as const;
const FAILS = [{ value: "yes", label: "Fail its check" }, { value: "no", label: "Let it pass" }] as const;
const ASKS = [["verdict", "What its release changed", SAYS], ["proof", "Whether its fix holds", SAYS], ["block", "When something got worse", FAILS]] as const;

function Asks({ connected, mayChange, blocks }: { connected: Connected | undefined; mayChange: boolean; blocks: boolean }) {
  const change = useDo(changeGithubFn);
  return (
    <Block kind="branch" title="On a pull request">
      {ASKS.slice(0, blocks ? 3 : 2).map(([key, name, options]) => (
        <Setting key={key} beside name={name}>
          {!connected ? <Hole w={136} as="control" /> : mayChange ? <Select hideLabel label={name} options={options} value={connected[key] ? "yes" : "no"} onChange={(value) => change.run({ [key]: value === "yes" })} disabled={change.working} /> : options[connected[key] ? 0 : 1].label}
        </Setting>
      ))}
      {change.wrong && <Pad><p className={form.refused} role="alert">{change.wrong}</p></Pad>}
      {change.again}
    </Block>
  );
}
