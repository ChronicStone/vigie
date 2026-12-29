import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { InstallerAsks } from "../connect/ask.tsx";
import { Arrival } from "../connect/arrival.tsx";
import { KeyPart } from "../connect/key.tsx";
import { BUILDS, WAYS, type Way } from "../connect/choices.ts";
import { type Step, stepsOf } from "../connect/ways.ts";
import { arrivalsFn, whereToSendFn } from "../fns/connect.ts";
import { Answer, Block, Code, CopyButton, Hole, Segmented, Split, Tabs, usePlan, Within } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { projectHere } from "../lib/project.ts";
import { environments, useScope } from "../lib/scope.ts";
import { PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

const search = z.object({ way: z.enum(WAYS.map(({ value }) => value)).optional().catch(undefined), /** What builds the website. */ build: z.enum(BUILDS.map(({ value }) => value)).optional().catch(undefined), /** An installer opened this page, and waits for an answer. */ code: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/connect")({ validateSearch: search, component: ConnectPage });

type Where = Awaited<ReturnType<typeof whereToSendFn>>;
type To = Pick<Where, "local" | "url" | "otlp">;
/** Until the server says it, it is where this page was opened. */
const HERE = typeof location === "undefined" ? "" : location.origin;
/** How many lines it is on screen, `wide`: the letters one of them holds. */
const linesOf = (text: string, wide: number) => text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / wide)), 0);
/** Nothing in an app does it for these: they are told the key, so it comes first. */
const BY_HAND: readonly Way[] = ["node", "otel"];

function ConnectPage() {
  const where = useFn(whereToSendFn, undefined, { refetchInterval: false, staleTime: Infinity });
  const [opened] = useState(Date.now);
  const page = (data?: Where) => <Page where={data} opened={opened} since={data && opened + data.now - where.dataUpdatedAt} />;
  return (
    <>
      <PageName up={{ label: "Services", to: "/services/list" }}>Connect an app</PageName>
      <Answer of={where} waiting={page()}>{page}</Answer>
    </>
  );
}

function Page({ where, opened, since }: { where?: Where; opened: number; /** When the page was opened, on the clock of the server. */ since?: number }) {
  const { at: { way = "agent", build = "vite", code }, step } = useAddress(Route);
  const { env } = useScope();
  const mayMake = useShellData().data?.me.may.includes("keys:manage") ?? true;
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState(env);
  // The key of a page is not the one of an app: each way keeps to its own.
  const [made, setMade] = useState<{ secret: string; at: number; forSite: boolean }>();
  const narrow = useNarrow();
  const forSite = way === "web";
  const secret = made?.forSite === forSite ? made.secret : null;
  const [app, setApp] = useState<{ service: string; environment: string }>();
  const arrivals = useFn(arrivalsFn, { since: since ?? 0, ...app }, { enabled: since !== undefined, refetchInterval: 3000 });
  const came = arrivals.data?.came;
  // The one that came stays on screen, whatever else connects.
  if (came && !app) setApp({ service: came.service, environment: came.environment });
  const to = usePlan<To>("where apps send", where && { local: where.local, url: where.url, otlp: where.otlp }, { local: false, url: HERE, otlp: `${HERE}/otlp` });
  const steps = stepsOf(way, { ...to, environment, name: name.trim() || "shop-api", secret }, build);
  const keyFirst = BY_HAND.includes(way);
  // The one white button: the key where nothing works without it, else what is given to the app. Then the app itself.
  const asksKey = keyFirst && !to.local && !secret && mayMake;
  const key = !to.local && way !== "agent" && <KeyPart key={forSite ? "site" : "app"} forSite={forSite} first={keyFirst} mayMake={mayMake} project={projectHere()?.id} environments={environments()} environment={environment} onEnvironment={setEnvironment} name={name} onName={setName} secret={secret} onMade={(secret) => setMade({ secret, at: arrivals.data?.now ?? 0, forSite })} url={to.url} />;
  const copy = (text: string, isFirst: boolean) => (where ? <CopyButton kind={isFirst && !asksKey && !came ? "primary" : undefined} text={text} /> : <Hole w={56} as="control" />);
  const read = (text: string, lang: Step["lang"], from?: number) => (where ? <Code lang={lang} from={from}>{text}</Code> : <Code lang={lang} from={from} waiting={linesOf(text, narrow ? 36 : Infinity)} />);
  const tabs = <Tabs label="How" tabs={WAYS} value={way} onChange={(next: Way) => step({ way: next })} />;
  // An agent is given one text, whole. A person does it one part after the other.
  const [first, ...others] = steps;
  const what = way === "agent" ? (
    <>
      <Block fills title={first!.title} tabs={tabs} actions={copy(first!.text, true)}>{read(first!.shown ?? first!.text, first!.lang, 1)}</Block>
      {others.map(({ kind, title, lang, text }) => <Block key={title} kind={kind} title={title} actions={copy(text, false)}>{read(text, lang)}</Block>)}
    </>
  ) : (
    <Block fills title="How" tabs={tabs}>
      {keyFirst && key}
      {steps.map(({ title, lang, text, meta, builds }, i) => <Within key={i} title={title} meta={meta} actions={<>{builds && <Segmented label="Built with" options={BUILDS} value={build} onChange={(next) => step({ build: next })} />}{copy(text, i === 0)}</>}>{read(text, lang)}</Within>)}
      {!keyFirst && key}
    </Block>
  );
  return (
    <Split label="What arrives" rail={code && !app ? null : <Arrival name={app?.service ?? name.trim()} data={arrivals.data} now={arrivals.data?.now ?? since ?? opened} after={made?.at ?? 0} />}>
      {code ? <InstallerAsks code={code} onAllowed={setApp} onOther={() => step({ code: undefined })} /> : what}
    </Split>
  );
}
