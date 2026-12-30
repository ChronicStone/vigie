import { useState, type ReactNode } from "react";
import type { Step } from "@server/answers/trace-steps.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import * as say from "@web/lib/say.ts";
import { iconOf, tookOf } from "@web/lib/steps.ts";
import { Among, Amount, asStep, Block, Button, Code, copyText, Hole, IconButton, lettersOf, Pairs, Read, Scrolls, Section, sqlLines, Tag, Words } from "../kit/index.ts";
import { among, causeOf, toldIn } from "./reading.ts";
import css from "./trace.module.css";

const CODE = /^\d{3}\b/;
export const isBroke = (step: Step) => step.bad && !step.carried;
/** What is said beside its name: what it answered, or that it did not run. */
function stateOf(step: Step) {
  if (isBroke(step)) return <Tag>{CODE.exec(step.why)?.[0] ?? "Failed"}</Tag>;
  if (step.missing) return <Tag tone="quiet">Never reached</Tag>;
  if (step.run && step.run.state !== "done") return step.run.state === "failed" ? <Tag>Failed</Tag> : step.run.state === "refused" ? <Tag tone="warn">Refused</Tag> : <Tag tone="quiet">Not taken yet</Tag>;
  return undefined;
}

/** One step in one block: its whole name, how long it took, then its parts, which scroll under it. */
export function StepBlock({ step, onClose, footer, children }: { step: Step; onClose?: () => void; footer?: ReactNode; children: ReactNode }) {
  const isOver = !step.missing && step.run?.state !== "waiting";
  return (
    <Block list asks tone={isBroke(step) ? "bad" : undefined} called={step.name} title={<Read as={asStep(iconOf(step))} wraps>{step.name}</Read>} tag={stateOf(step)} footer={footer} ruled
      actions={<>{isOver && <b className={css.step}><Amount>{say.length(tookOf(step))}</Amount></b>}{onClose && <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />}</>}>
      <Scrolls of={step.id}>{children}</Scrolls>
    </Block>
  );
}
export function StepBlockToCome({ tag, closes, children }: { tag: boolean; closes?: boolean; children: ReactNode }) {
  return <Block list called="This step" title={<Hole w={180} />} tag={tag && <Hole w={38} as="tag" />} actions={<><b className={css.step}><Hole w={52} /></b>{closes && <IconButton kind="quiet" icon="close" label="Close" disabled />}</>}><Scrolls of={null}>{children}</Scrolls></Block>;
}

/** Why it broke, in its own words, and what they say to do. */
function whyOf(step: Step, trace: TracePage): string[] {
  if (!isBroke(step) && !(step.depth === 0 && trace.failed)) return [];
  const said = causeOf(trace).map(([, words]) => words);
  return said.length ? said : [step.why.replace(CODE, "").trim()].filter(Boolean);
}
export function Cause({ step, trace }: { step: Step; trace: TracePage }) {
  const said = whyOf(step, trace);
  return said.length > 0 && <div className={css.cause}>{said.map((words) => <p key={words}>{words}</p>)}</div>;
}
/** What its wait keeps of it: the letters of each word. */
export const causeToCome = (step: Step, trace: TracePage) => whyOf(step, trace).map(lettersOf);
export const CauseToCome = ({ said }: { said: readonly number[][] }) => said.length > 0 && <div className={css.cause}>{said.map((letters, i) => <p key={i}><Words of={letters} wide={i ? 7.2 : 7.9} /></p>)}</div>;

const CopyIt = ({ of }: { of: string }) => <IconButton kind="quiet" icon="copy" label="Copy" onClick={() => copyText(of)} />;
/** More lines than that push what is under them out of sight. */
const LINES = 17;
/** What it asked the database, whole when one wants it. */
export function Statement({ of }: { of: string }) {
  const [isWhole, setWhole] = useState(false);
  const lines = sqlLines(of).split("\n");
  const over = isWhole || lines.length <= LINES + 3 ? 0 : lines.length - LINES;
  return (
    <div className={css.statement}>
      <Code lang="sql">{(over ? lines.slice(0, LINES) : lines).join("\n")}</Code>
      {over > 0 && <div className={css.more}><Button kind="quiet" onClick={() => setWhole(true)}>{say.times(over, "more line")}</Button></div>}
      <CopyIt of={of} />
    </div>
  );
}
export const AddressToCome = () => <div className={css.statement}><p className={css.address}><Hole w={240} /></p></div>;
export const StatementToCome = ({ lines }: { lines: number }) => <div className={css.statement}><Code lang="sql" waiting={Math.min(lines, LINES)} /></div>;
/** Whom it asked, by its whole address. */
export const Address = ({ of }: { of: string }) => <div className={css.statement}><p className={css.address}><Read as="address" wraps>{of}</Read></p><CopyIt of={of} /></div>;
export const addressOf = ({ kind, attrs }: Step) => (kind === "provider" ? attrs["url.full"] || undefined : undefined);

export const UsualToCome = () => <Section plain title="Usual"><Among waiting /></Section>;
/** Where this one stands among the same step of other traces. */
export function Usual({ step, actions }: { step: Step; /** The page of all of them. */ actions?: ReactNode }) {
  if (!hasUsual(step)) return null;
  const took = tookOf(step);
  return <Section plain title="Usual" sum={say.times(step.usual.spread.length, "other")} actions={actions}><Among name="This one" value={took} {...among(step.usual.spread)} format={say.length} label={`This one took ${say.length(took)}, among ${step.usual.spread.length} others`} /></Section>;
}

export const hasUsual = (step: Step): step is Step & { usual: NonNullable<Step["usual"]> } => Boolean(step.usual?.spread.length) && !step.calls.length;

const TOGETHER = { database: "statement", provider: "call", model: "call", cache: "call", queue: "job", code: "step" } as const;
/** What is known of it, but for what stands over it. */
export function factsOf(step: Step, trace: TracePage): (readonly [name: string, value: string])[] {
  const took = tookOf(step);
  const part = took / Math.max(1, trace.lasted);
  const { attrs } = step;
  const same = trace.steps.filter((one) => !one.missing && !one.run && one.parent === step.parent && one.name === step.name && one.hash === step.hash);
  // Those of its kind that ran at the same moment, without what holds others.
  const beside = step.kind === "code" || step.missing ? 0 : trace.steps.filter((one) => one.kind === step.kind && !one.missing && !one.run && one.start < step.start + step.duration && one.start + one.duration > step.start).length;
  const facts: [string, string | false | undefined][] = [
    ["Answer", isBroke(step) && CODE.test(step.why) && step.why],
    ["Started", step.depth > 0 && !step.missing && `+${say.length(Math.max(0, step.start))}`],
    ["Share of the trace", step.depth > 0 && !step.missing && !step.run && part >= 0.01 && part <= 1 && say.share(part)],
    ["Asked", step.calls.length > 0 && say.often(step.calls.length)],
    ["Of the same", same.length > 1 && `${same.indexOf(step) + 1} of ${same.length}`],
    ["In parallel", beside > 1 && say.times(beside, TOGETHER[step.kind])],
    ["Database", [attrs["db.system"] ?? attrs["db.system.name"], attrs["db.namespace"] ?? attrs["db.name"]].filter(Boolean).join(" ")],
    ["Service", step.service !== trace.service && step.service],
  ];
  return facts.filter((fact): fact is [string, string] => Boolean(fact[1]));
}
export const Facts = ({ step, trace }: { step: Step; trace: TracePage }) => { const rows = factsOf(step, trace); return rows.length > 0 && <Pairs of="step" rows={rows} />; };

const SHOWN = /^(db\.(query\.text|statement|repeatedStatement)|gen_ai\.(input|output)|ai\.(prompt|response)|http\.response\.body|error\.stack|why$|fix$|vigie\.|url\.full$|db\.(system|namespace|name)\b)/;
/** All that a request or a run was, when its line was not kept. */
export const fieldsIn = (attrs: Record<string, string>) => Object.entries(attrs).filter(([key, value]) => value !== "" && !SHOWN.test(key));
/** All that was recorded about it and is not already on screen. Where its code is not shown, its file is named. */
export function fieldsOf(step: Step, trace: TracePage, hasSource: boolean) {
  const event = step.depth === 0 ? toldIn(trace).find(({ kind, id }) => (kind === "request" || kind === "task") && (step.logs.includes(id) || id === trace.counted?.id)) : undefined;
  return Object.entries({ ...step.attrs, ...event?.attrs }).filter(([key, value]) => value !== "" && !SHOWN.test(key) && !(hasSource && key.startsWith("code.")));
}
