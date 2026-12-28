import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { InstallerAsks } from "../connect/ask.tsx";
import { Arrival } from "../connect/arrival.tsx";
import { KeyBlock } from "../connect/key.tsx";
import { BUILDS, WAYS, type Way } from "../connect/choices.ts";
import { stepsOf } from "../connect/ways.ts";
import { arrivalsFn, whereToSendFn } from "../fns/connect.ts";
import { Answer, Block, Button, Code, CopyButton, Hole, Segmented, Split, Tabs, usePlan } from "../kit/index.ts";
import { useAddress } from "../lib/address.ts";
import { useFn } from "../lib/api.ts";
import { projectHere } from "../lib/project.ts";
import { environments, useScope } from "../lib/scope.ts";
import { BarTabs, PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

const search = z.object({ way: z.enum(WAYS.map(({ value }) => value)).optional().catch(undefined), /** What builds the website. */ build: z.enum(BUILDS.map(({ value }) => value)).optional().catch(undefined), /** An installer opened this page, and waits for an answer. */ code: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/connect")({ validateSearch: search, component: ConnectPage });

type Where = Awaited<ReturnType<typeof whereToSendFn>>;
type To = Pick<Where, "local" | "url" | "otlp">;
/** Until the server says it, it is where this page was opened. */
const HERE = typeof location === "undefined" ? "" : location.origin;
/** What an agent is given is copied, and read by few: its first lines say what it is. */
const FEW = 13;
const isLong = (text: string) => text.split("\n").length > 2 * FEW;
const headOf = (text: string) => text.split("\n").slice(0, FEW).join("\n");
/** Nothing in an app does it for these: they are told the key, so it comes first. */
const BY_HAND: readonly Way[] = ["node", "otel"];

function ConnectPage() {
  const where = useFn(whereToSendFn, undefined, { refetchInterval: false, staleTime: Infinity });
  const [opened] = useState(Date.now);
  const page = (data?: Where) => <Page where={data} since={data && opened + data.now - where.dataUpdatedAt} />;
  return (
    <>
      <PageName up={{ label: "Services", to: "/services/list" }}>Connect an app</PageName>
      <Answer of={where} waiting={page()}>{page}</Answer>
    </>
  );
}

function Page({ where, since }: { where?: Where; /** When the page was opened, on the clock of the server. */ since?: number }) {
  const { at: { way = "agent", build = "vite", code }, step } = useAddress(Route);
  const { env } = useScope();
  const mayMake = useShellData().data?.me.may.includes("keys:manage") ?? true;
  const [name, setName] = useState("");
  const [environment, setEnvironment] = useState(env);
  // The key of a page is not the one of an app: each way keeps to its own.
  const [made, setMade] = useState<{ secret: string; at: number; forSite: boolean }>();
  const [whole, setWhole] = useState(false);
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
  const key = !to.local && <KeyBlock key={forSite ? "site" : "app"} forSite={forSite} first={keyFirst} mayMake={mayMake} project={projectHere()?.id} environments={environments()} environment={environment} onEnvironment={setEnvironment} name={name} onName={setName} secret={secret} onMade={(secret) => setMade({ secret, at: arrivals.data?.now ?? 0, forSite })} url={to.url} />;
  return (
    <Split label="What arrives" rail={code && !app ? null : <Arrival name={app?.service ?? name.trim()} data={arrivals.data} after={made?.at ?? 0} />}>
      {code ? <InstallerAsks code={code} onAllowed={setApp} onOther={() => step({ code: undefined })} /> : (
        <>
          <BarTabs><Tabs label="How" tabs={WAYS} value={way} onChange={(next: Way) => step({ way: next })} /></BarTabs>
          {keyFirst && key}
          {steps.map(({ kind, title, lang, text, meta, builds }, i) => <Block key={i} kind={kind} title={title} meta={meta} actions={<>{isLong(text) && <Button kind="quiet" onClick={() => setWhole(!whole)}>{whole ? "Less" : "Show all"}</Button>}{builds && <Segmented label="Built with" options={BUILDS} value={build} onChange={(next) => step({ build: next })} />}{where ? <CopyButton kind={i === 0 && !asksKey && !came ? "primary" : "quiet"} text={text} /> : <Hole w={56} as="control" />}</>}><Code lang={lang}>{isLong(text) && !whole ? headOf(text) : text}</Code></Block>)}
          {!keyFirst && key}
        </>
      )}
    </Split>
  );
}
