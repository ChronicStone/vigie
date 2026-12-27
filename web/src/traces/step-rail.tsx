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
import { iconOf, tookOf } from "@web/lib/steps.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { asStep, Block, ButtonLink, Code, CopyButton, Hole, IconButton, Ident, Measure, Pairs, sqlLines, Tag, usePlan } from "../kit/index.ts";
import { useScreen } from "../kit/slot.tsx";
import { LogLines } from "../shell/log-lines.tsx";
import { FieldsToCome, RecordedFields } from "../shell/recorded-fields.tsx";
import { Proof, ProofToCome, shownOf, tokensOf, type Shown } from "./proof.tsx";
import { atOnce, causeOf, diffOf } from "./reading.ts";

const LOGS = 12;
type Plan = { tag: boolean; proof: Shown; cause: string[]; sql: number; logs: number; fields: string[] };
const FIRST: Plan = { tag: false, proof: "standing", cause: [], sql: 0, logs: 0, fields: ["http.request.method", "url.full", "server.address"] };
const linkTo = (of: Subject, words: string) => <ButtonLink kind="quiet" render={<Go {...toOf(of)} />}>{words}</ButtonLink>;

/** Everything about one step: how long against usual, the drawing that proves it, then what to fix it with. */
export function StepRail({ trace, step, onSelect, onClose }: { trace: TracePage; step: Step; onSelect: (id: string) => void; /** Left out on a phone, where the drawer has its own. */ onClose?: () => void }) {
  const inside = trace.steps.filter(({ parent }) => parent === step.id);
  const root = step.depth === 0 && step.id !== "waited";
  const logs = trace.logs.filter(({ id, spanId }) => step.logs.includes(id) || (root && !spanId)).slice(0, LOGS);
  const broke = step.bad && !step.carried;
  const same = trace.steps.filter((one) => !one.missing && !one.run && one.parent === step.parent && one.name === step.name && one.hash === step.hash);
  const took = tookOf(step);
  const usual = step.usual && Math.abs(took - step.usual.ms) > step.usual.ms * 0.3 + 2 && !step.before ? `usually ${say.length(step.usual.ms)}` : undefined;
  // The statement of the release before when there is one, or the same one for all the values at once.
  const better = step.calls.length ? step.before?.statement || atOnce(step.statement) : null;
  const part = took / Math.max(1, trace.lasted);
  const beside = same.length > 1 ? `${same.indexOf(step) + 1} of ${same.length}` : step.calls.length ? say.often(step.calls.length) : root || step.run || part < 0.01 || part > 1 ? undefined : `${say.share(part)} of the trace`;
  // What was asked of the app is a request, whatever it did to answer: its route has a name here and one in the code.
  const event = root && trace.route ? trace.logs.find(({ kind }) => kind === "request") : undefined;
  const cause = broke || (root && trace.failed) ? causeOf(trace) : [];
  const source = useSource(trace.id, step);
  const fields = fieldsOf(step, trace, source !== null);
  const tokens = step.kind === "model" ? tokensOf(step.attrs) : [];
  const answer = ANSWERS.map((key) => step.attrs[key]).find(Boolean);
  const go = useGo();
  usePlan<Plan>("step beside", { tag: broke, proof: shownOf(step, inside), cause: cause.map(([name]) => name), sql: sqlOf(step) ? sqlLines(sqlOf(step)!).split("\n").length : 0, logs: logs.length, fields: fields.map(([name]) => name) }, FIRST);
  const state = broke ? <Tag>{/^\d{3}\b/.exec(step.why)?.[0] ?? step.why}</Tag> : step.run && step.run.state !== "done" ? <Tag tone={step.run.state === "failed" ? "bad" : "quiet"}>{step.run.state === "failed" ? "Failed" : "Not taken yet"}</Tag> : undefined;
  const { main } = useScreen(
    root && trace.route ? { screen: "request", id: trace.id, name: [event?.attrs["route.name"], `${trace.method} ${trace.route}`, trace.route] } : { screen: "step", id: `${trace.id}:${step.id}` },
    {
      blocks: {
        summary: (
          <Block kind={iconOf(step)} tone={broke ? "bad" : undefined} title={<Ident as={asStep(iconOf(step))}>{step.name}</Ident>} tag={state}
            // The reason after the code gives way before the name does.
            meta={onClose && broke ? step.why.replace(/^\d{3}\b/, "").trim() || undefined : undefined}
            actions={onClose && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />}
            footer={elsewhere(trace, step)}>
            {step.missing ? <Measure value="Never reached" /> : step.run?.state === "waiting" ? <Measure value="In the queue" /> : <Measure {...say.read(say.length(took))} label={beside} aside={usual} />}
            <Proof step={step} inside={inside} onSelect={onSelect} />
          </Block>
        ),
        cause: cause.length > 0 && <Block kind="issue" title="Cause"><Pairs rows={cause} /></Block>,
        statement: better ? (
          <Block kind="release" title="Fix" meta={step.before?.statement ? <Ident as="release">{step.before.version}</Ident> : undefined} actions={<>{statementLink(step)}<CopyButton kind="primary" text={better} /></>}><Code lang="sql" diff>{diffOf(sqlLines(step.statement), sqlLines(better))}</Code></Block>
        ) : sqlOf(step) && (
          <Block kind="database" title="SQL" actions={<>{statementLink(step)}<CopyButton kind="quiet" text={step.statement} /></>}><Code lang="sql">{sqlLines(step.statement)}</Code></Block>
        ),
        tokens: tokens.length > 0 && <Block kind="message" title="Tokens"><Pairs rows={tokens} /></Block>,
        answer: answer && <Block kind="provider" title="Answer" actions={<CopyButton kind="quiet" text={answer} />}><Code lang="json">{pretty(answer)}</Code></Block>,
        logs: logs.length > 0 && <TraceLogs trace={trace} logs={logs} />,
        source: step.file && source && (
          <Block kind="file" title={<Ident>{`${step.file.path}:${step.file.line}`}</Ident>} actions={source.url && <ButtonLink kind="quiet" render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
            <Code lang="ts" from={source.lines[0]?.n} hit={step.bad || step.calls.length ? source.line : undefined}>{source.lines.map(({ text }) => text).join("\n")}</Code>
          </Block>
        ),
        host: root && <Busy trace={trace} />,
        fields: <RecordedFields of={fields} onField={(name, value) => go("/traces", { q: toggled("", name, value) })} />,
      },
    },
  );
  return <>{main}</>;
}

/** The same blocks as the step that was read last, before this one comes. */
export function StepToCome() {
  const { tag, proof, cause, sql, logs, fields } = usePlan<Plan>("step beside", undefined, FIRST);
  return (
    <>
      <Block kind="steps" title={<Hole w={180} />} tag={tag && <Hole w={38} as="tag" />} actions={<IconButton kind="quiet" icon="close" label="Close" disabled />}><Measure /><ProofToCome shown={proof} /></Block>
      {cause.length > 0 && <Block kind="issue" title="Cause"><Pairs waiting={cause} /></Block>}
      {sql > 0 && <Block kind="database" title="SQL"><Code lang="sql" waiting={sql} /></Block>}
      {logs > 0 && <Block kind="logs" title="Logs"><LogLines /></Block>}
      <FieldsToCome names={fields} />
    </>
  );
}

/** The other traces and pages this step belongs to. */
function elsewhere(trace: TracePage, step: Step): ReactNode {
  const to = (id: string, words: string) => <ButtonLink render={<Go {...toOf({ is: "trace", id })} />}>{words}</ButtonLink>;
  if (step.run) return <>{step.run.trace && to(step.run.trace, "Open its trace")}<ButtonLink kind={step.run.trace ? "quiet" : "secondary"} render={<Go {...toOf({ is: "run", id: step.run.id, trace: step.run.trace })} />}>Open run</ButtonLink></>;
  if (step.id === "waited" && trace.producer) return to(trace.producer.trace, "Open what queued it");
  return undefined;
}

const sqlOf = (step: Step) => (step.kind === "cache" ? undefined : step.statement || undefined);
const statementLink = ({ hash }: Step) => hash !== "0" && linkTo({ is: "query", hash }, "Open query");
const ANSWERS = ["http.response.body", "http.response.body.content", "provider.response"];
const pretty = (text: string) => { try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; } };

export function TraceLogs({ trace, logs }: { trace: TracePage; logs: TracePage["logs"] }) {
  return (
    <Block kind="logs" title="Logs" meta={say.count(trace.logs.length)} actions={<ButtonLink kind="quiet" render={<Go to="/logs" search={{ q: `trace:${trace.id}`, from: Math.floor(trace.from) - 60_000, to: Math.ceil(trace.from + trace.lasted) + 60_000 }} />}>Open in logs</ButtonLink>}>
      <LogLines lines={logs} trace={trace.id} />
    </Block>
  );
}

/** The code of the step in the release that ran, when Vigie can read it. */
function useSource(trace: string, step: Step) {
  const { env } = useScope();
  return useFn(stepSourceFn, { id: trace, env, step: step.id }, { enabled: Boolean(step.file?.line), staleTime: Infinity, refetchInterval: false }).data ?? null;
}

/** The machine was busier than the hour before, while a trace took far longer than it should. */
function Busy({ trace }: { trace: TracePage }) {
  const { env } = useScope();
  const slow = trace.usual !== null && trace.took > trace.usual.slow;
  const { data } = useFn(hostPressureFn, { env, at: trace.at, service: trace.service }, { enabled: slow, staleTime: Infinity, refetchInterval: false });
  if (!slow || !data?.length) return null;
  return <Block kind="service" title="Host" meta="against 1 h before"><Pairs rows={data.map(({ label, near, base }) => [label, say.figure(near / base, "x")])} /></Block>;
}

const SHOWN = /^(db\.(query\.text|statement|repeatedStatement)|gen_ai\.(input|output)|ai\.(prompt|response)|http\.response\.body|error\.stack|why$|fix$|vigie\.)/;
/** All that was recorded about it and is not already on screen. Where its code is not shown, its file is named. */
function fieldsOf(step: Step, trace: TracePage, hasSource: boolean) {
  const event = step.depth === 0 ? trace.logs.find(({ kind, id }) => (kind === "request" || kind === "task") && step.logs.includes(id)) : undefined;
  return Object.entries({ ...step.attrs, ...event?.attrs }).filter(([key, value]) => value !== "" && !SHOWN.test(key) && !(hasSource && key.startsWith("code.")));
}
