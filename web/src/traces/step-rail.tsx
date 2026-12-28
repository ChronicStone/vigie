import type { ReactNode } from "react";
import type { Step } from "@server/answers/trace-steps.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import { hostPressureFn } from "@web/fns/backend.ts";
import { stepSourceFn } from "@web/fns/traces.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { toggled } from "@web/lib/query.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Code, CopyButton, copyText, IconButton, Ident, Pairs, Section, sqlLines, Stack, usePlan } from "../kit/index.ts";
import { useScreen } from "../kit/slot.tsx";
import { LogLines } from "../shell/log-lines.tsx";
import { PairsToCome, RecordedPairs } from "../shell/recorded-fields.tsx";
import { Proof, ProofToCome, shownOf, tokensOf, type Shown } from "./proof.tsx";
import { atOnce, causeOf, diffOf } from "./reading.ts";
import { Address, addressOf, AddressToCome, Cause, CauseToCome, Facts, factsOf, hasUsual, isBroke, Statement, StatementToCome, StepBlock, StepBlockToCome, Usual, UsualToCome } from "./step-parts.tsx";

const LOGS = 12;
type Plan = { tag: boolean; cause: number; sql: number; address: boolean; usual: boolean; proof: Shown; facts: string[]; tokens?: string[]; answer?: number; logs: number; fields: string[] };
const FIRST: Plan = { tag: false, cause: 0, sql: 0, address: false, usual: true, proof: null, facts: ["Started", "Share of the trace"], logs: 0, fields: ["http.request.method", "url.full", "server.address"] };
const linkTo = (of: Subject, words: string) => <ButtonLink kind="quiet" render={<Go {...toOf(of)} />}>{words}</ButtonLink>;

/** A trace of a few steps has room under them for what it said and for the line of code that broke it: its page is full, and the step beside them does not say it again. */
export const isShort = ({ steps }: TracePage) => steps.length <= 12;

/** Everything about one step, in one block: why it broke, what it asked, how long against usual, then all that was recorded. */
export function StepRail({ trace, step, broken, onSelect, onClose }: { trace: TracePage; step: Step; /** The step that broke the trace. */ broken: Step | undefined; onSelect: (id: string) => void; /** Left out on a phone, where the drawer has its own. */ onClose?: () => void }) {
  const root = step.depth === 0 && step.id !== "waited";
  // All of a short trace stands beside it already.
  const inside = root && isShort(trace) ? [] : trace.steps.filter(({ parent }) => parent === step.id);
  const logs = isShort(trace) ? [] : logsOf(trace, step);
  // The statement of the release before when there is one, or the same one for all the values at once.
  const better = step.calls.length ? step.before?.statement || atOnce(step.statement) : null;
  // What was asked of the app is a request, whatever it did to answer: its route has a name here and one in the code.
  const event = root && trace.route ? trace.logs.find(({ kind }) => kind === "request") : undefined;
  const source = useSource(trace.id, step);
  const fields = fieldsOf(step, trace, source !== null);
  const tokens = step.kind === "model" ? tokensOf(step.attrs) : [];
  const answer = ANSWERS.map((key) => step.attrs[key]).find(Boolean);
  const [sql, address] = [sqlOf(step), addressOf(step)];
  const go = useGo();
  // That of the whole of a short trace stands under its steps.
  const showsUsual = hasUsual(step) && !(root && isShort(trace) && !trace.failed);
  const cause = isBroke(step) || (root && trace.failed) ? Math.max(isBroke(step) ? 1 : 0, causeOf(trace).length) : 0;
  usePlan<Plan>("step beside", { tag: isBroke(step), cause, sql: sql ? sqlLines(sql).split("\n").length : 0, address: !sql && address !== undefined, usual: showsUsual, proof: shownOf(step, inside), facts: factsOf(step, trace).map(([name]) => name), tokens: tokens.map(([name]) => name), answer: answer ? pretty(answer).split("\n").length : 0, logs: logs.length, fields: fields.map(([name]) => name) }, FIRST);
  const query = step.hash !== "0" && step.statement ? linkTo({ is: "query", hash: step.hash }, "Open query") : undefined;
  const { main } = useScreen(
    root && trace.route ? { screen: "request", id: trace.id, name: [event?.attrs["route.name"], `${trace.method} ${trace.route}`, trace.route] } : { screen: "step", id: `${trace.id}:${step.id}` },
    {
      blocks: {
        cause: <Cause step={step} trace={trace} />,
        statement: better ? (
          <Section title="Fix" sum={step.before?.statement ? <Ident as="release">{step.before.version}</Ident> : undefined} actions={<>{query}<CopyButton text={better} /></>}><Code lang="sql" diff>{diffOf(sqlLines(step.statement), sqlLines(better))}</Code></Section>
        ) : sql ? <Statement key={step.id} of={sql} /> : address && <Address of={address} />,
        summary: <>{showsUsual && <Usual step={step} actions={query} />}<Proof step={step} inside={inside} onSelect={onSelect} /><Facts step={step} trace={trace} /></>,
        tokens: tokens.length > 0 && <Section title="Tokens"><Pairs rows={tokens} /></Section>,
        answer: answer && <Section title="Answer" actions={<CopyButton kind="quiet" text={answer} />}><Code lang="json">{pretty(answer)}</Code></Section>,
        logs: logs.length > 0 && <TraceLogs trace={trace} logs={logs} />,
        source: step === broken && trace.failed ? !isShort(trace) && <Failure trace={trace} source={source} /> : step.file && source && (
          <Section title="Code" sum={<Ident>{`${step.file.path}:${step.file.line}`}</Ident>} actions={source.url && <ButtonLink kind="quiet" render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
            <Around source={source} isHit={step.bad || step.calls.length > 0} />
          </Section>
        ),
        host: root && <Busy trace={trace} />,
        fields: fields.length > 0 && <Section title="Fields" sum={say.count(fields.length)}><RecordedPairs of={fields} onField={(name, value) => go("/traces", { is: "all", q: toggled("", name, value) })} /></Section>,
      },
    },
  );
  return <StepBlock step={step} onClose={onClose} footer={elsewhere(trace, step)}>{main}</StepBlock>;
}

/** The same parts as the step that was read last, before this one comes. */
export function StepToCome() {
  const { tag, cause, sql, address, usual, proof, facts, tokens = [], answer = 0, logs, fields } = usePlan<Plan>("step beside", undefined, FIRST);
  return (
    <StepBlockToCome tag={tag} closes>
      {cause > 0 && <CauseToCome lines={cause} />}
      {sql > 0 ? <StatementToCome lines={sql} /> : address && <AddressToCome />}
      {usual && <UsualToCome />}
      <ProofToCome shown={proof} />
      {facts.length > 0 && <Pairs of="step" waiting={facts} />}
      {tokens.length > 0 && <Section title="Tokens"><Pairs waiting={tokens} /></Section>}
      {answer > 0 && <Section title="Answer"><Code lang="json" waiting={answer} /></Section>}
      {logs > 0 && <Section plain title="Logs"><LogLines /></Section>}
      {fields.length > 0 && <Section title="Fields"><PairsToCome names={fields} /></Section>}
    </StepBlockToCome>
  );
}

/** Under the steps of a short trace: the error that broke it, or where the whole of it stands among the others, then what it said. */
export function UnderSteps({ trace, broken }: { trace: TracePage; broken: Step | undefined }) {
  const source = useSource(trace.id, broken);
  const root = trace.steps.find(({ depth, id }) => depth === 0 && id !== "waited");
  return (
    <>
      {trace.failed ? <Failure trace={trace} source={source} /> : root && <Usual step={root} />}
      {trace.logs.length > 0 && <TraceLogs trace={trace} logs={trace.logs.slice(0, LOGS)} />}
    </>
  );
}

/** What the next wait keeps of them. */
export type UnderShape = { error: number; usual: boolean; logs: number };
export function underOf(trace: TracePage): UnderShape {
  const short = isShort(trace);
  const stack = trace.failed ? trace.logs.map(({ attrs }) => attrs["error.stack"]).find(Boolean) : undefined;
  return { error: short && stack ? stack.trim().split("\n").length : 0, usual: short && !trace.failed && trace.steps.some((step) => step.depth === 0 && step.id !== "waited" && hasUsual(step)), logs: short ? Math.min(LOGS, trace.logs.length) : 0 };
}
export const UnderToCome = ({ error, usual, logs }: UnderShape) => <>{error > 0 && <Section title="Error"><Code lang="text" waiting={error} /></Section>}{usual && <UsualToCome />}{logs > 0 && <Section plain title="Logs"><LogLines /></Section>}</>;

/** Its error as it was thrown, and the code around it when Vigie can read that release. */
function Failure({ trace, source }: { trace: TracePage; source: ReturnType<typeof useSource> }) {
  const stack = trace.failed && trace.logs.map(({ attrs }) => attrs["error.stack"]).find(Boolean);
  return stack ? <Section title="Error" actions={<IconButton kind="quiet" icon="copy" label="Copy the error" onClick={() => copyText(stack)} />}><Stack>{stack}</Stack>{source && <Around source={source} isHit />}</Section> : null;
}
const Around = ({ source, isHit }: { source: NonNullable<ReturnType<typeof useSource>>; isHit: boolean }) => <Code lang="ts" from={source.lines[0]?.n} hit={isHit ? source.line : undefined}>{source.lines.map(({ text }) => text).join("\n")}</Code>;

/** The other traces and pages this step belongs to. */
function elsewhere(trace: TracePage, step: Step): ReactNode {
  const to = (id: string, words: string) => <ButtonLink render={<Go {...toOf({ is: "trace", id })} />}>{words}</ButtonLink>;
  if (step.run) return <>{step.run.trace && to(step.run.trace, "Open its trace")}<ButtonLink kind={step.run.trace ? "quiet" : "secondary"} render={<Go {...toOf({ is: "run", id: step.run.id, trace: step.run.trace })} />}>Open run</ButtonLink></>;
  if (step.id === "waited" && trace.producer) return to(trace.producer.trace, "Open what queued it");
  return undefined;
}

const sqlOf = (step: Step) => (step.kind === "cache" ? undefined : step.statement || undefined);
const ANSWERS = ["http.response.body", "http.response.body.content", "provider.response"];
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };

/** What it wrote. The lines that name no step belong to the whole trace. */
const logsOf = (trace: TracePage, step: Step) => trace.logs.filter(({ id, spanId }) => step.logs.includes(id) || (step.depth === 0 && step.id !== "waited" && !spanId)).slice(0, LOGS);
const toLogs = (trace: TracePage) => <ButtonLink kind="quiet" render={<Go to="/logs" search={{ q: `trace:${trace.id}`, from: Math.floor(trace.from) - 60_000, to: Math.ceil(trace.from + trace.lasted) + 60_000 }} />}>Open logs</ButtonLink>;
const TraceLogs = ({ trace, logs }: { trace: TracePage; logs: TracePage["logs"] }) => <Section plain title="Logs" sum={say.count(trace.logs.length)} actions={toLogs(trace)}><LogLines lines={logs} trace={trace.id} /></Section>;
/** A trace that sent its lines and no step. */
export const OnlyLogs = ({ trace }: { trace: TracePage }) => <Block list kind="logs" title="Logs" meta={say.count(trace.logs.length)} actions={toLogs(trace)}><LogLines lines={trace.logs} trace={trace.id} /></Block>;

/** The code of the step in the release that ran, when Vigie can read it. */
function useSource(trace: string, step: Step | undefined) {
  const { env } = useScope();
  return useFn(stepSourceFn, { id: trace, env, step: step?.id ?? "" }, { enabled: Boolean(step?.file?.line), staleTime: Infinity, refetchInterval: false }).data ?? null;
}

/** The machine was busier than the hour before, while a trace took far longer than it should. */
function Busy({ trace }: { trace: TracePage }) {
  const { env } = useScope();
  const slow = trace.usual !== null && trace.took > trace.usual.slow;
  const { data } = useFn(hostPressureFn, { env, at: trace.at, service: trace.service }, { enabled: slow, staleTime: Infinity, refetchInterval: false });
  if (!slow || !data?.length) return null;
  return <Section title="Host" sum="against 1 h before"><Pairs rows={data.map(({ label, near, base }) => [label, say.figure(near / base, "x")])} /></Section>;
}

const SHOWN = /^(db\.(query\.text|statement|repeatedStatement)|gen_ai\.(input|output)|ai\.(prompt|response)|http\.response\.body|error\.stack|why$|fix$|vigie\.|url\.full$|db\.(system|namespace|name)\b)/;
/** All that was recorded about it and is not already on screen. Where its code is not shown, its file is named. */
function fieldsOf(step: Step, trace: TracePage, hasSource: boolean) {
  const event = step.depth === 0 ? trace.logs.find(({ kind, id }) => (kind === "request" || kind === "task") && step.logs.includes(id)) : undefined;
  return Object.entries({ ...step.attrs, ...event?.attrs }).filter(([key, value]) => value !== "" && !SHOWN.test(key) && !(hasSource && key.startsWith("code.")));
}
