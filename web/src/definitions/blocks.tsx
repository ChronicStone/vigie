import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { BlockJson, Data, FieldsJson, PanelJson } from "../../../sdk/json/index.ts";
import { flowBlockFn, pressButtonFn } from "@web/fns/definitions.ts";
import { errorText, useAct, useScoped } from "@web/lib/api.ts";
import { without } from "../../../server/lib/asked.ts";
import { fms, num } from "@web/lib/format.ts";
import { clock } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { exactly } from "@web/issues/when.ts";
import { Go, useGo, useZoom } from "@web/shell/go.tsx";
import { Answer, Block, Button, Chart, ChartGroup, columnsOf, Dialog, Empty, Field, Figures, Hole, Ident, type Kind, Pad, Pairs, Select, State, Table, type Columns, type Figure, type FigureToCome, usePlan } from "../kit/index.ts";
import { ask, askKey, thingAt, useAnswers, useFilled, useForget, useLayouts, useNames, type Filled, type Offered, type Subject, type Told } from "@web/lib/definitions.ts";
import { measureName, spoken, type Piece } from "./order.ts";
import { NOTHING } from "../question/figures.ts";
import { useShades } from "../question/inks.tsx";
import { useTells } from "@web/shell/silent.tsx";
import { useColumns } from "../shell/sql-rows.tsx";
import css from "./definitions.module.css";
import { Frame } from "./frame.tsx";
import { Groups, HIGH, Kept, None, ToCome } from "./shape.tsx";
import { at, linked, Thing, toLinks, type Values } from "./named.tsx";
import { NUMBERS, tickOf, written } from "./write.ts";

type Of<Is extends Piece["is"]> = Extract<Piece, { is: Is }>;

// ── Facts, links and buttons that follow each other ──────────────────────────────────────────────────────────────────

export function Card({ piece, values, screen }: { piece: Of<"card">; values: Values; screen: Subject }) {
  const { layouts } = useLayouts();
  const isAsked = ({ at: place }: (typeof piece.items)[number]) => { const value = values?.[at(place)]; return value !== undefined && "entity" in value && value.asks === true; };
  const answers = useAnswers(piece.items.filter(isAsked).map(({ at: place }) => place), screen);
  const found = piece.items.map(({ at: place, block }): { block: BlockJson; value?: Filled } => ({ block, value: answers[at(place)] ?? values?.[at(place)] }));
  const things = found.flatMap(({ value }) => (value && "entity" in value && value.id ? [{ entity: value.entity, id: value.id }] : []));
  // What the screen says of itself goes before what the thing says under the same name.
  const said = new Map(found.toSorted((a, b) => Number(Boolean(b.value && "entity" in b.value)) - Number(Boolean(a.value && "entity" in a.value))).flatMap(({ value }) => (value && "facts" in value ? value.facts : [])).map((fact) => [fact.label, fact]));
  const facts = [...said.values()];
  const inFacts = facts.flatMap(({ thing }) => thing ?? []);
  const nameOf = useNames(inFacts);
  const lead = found.find(({ value }) => value && "entity" in value)?.value as Extract<Filled, { entity: string }> | undefined;
  const others = things.filter(({ id }) => id !== lead?.id);
  const own = found.flatMap(({ block }) => ("facts" in block && block.title ? [block.title] : []))[0];
  const kindOf = found.find(({ block }) => "entity" in block)?.block as { entity: string } | undefined;
  const links = linked(found);
  const title = piece.title ?? lead?.name ?? own ?? (kindOf ? (layouts.entities[kindOf.entity]?.title ?? spoken(kindOf.entity)) : facts.length || !links.length ? "Facts" : "Links");
  const buttons = found.flatMap(({ value }) => {
    const offered = value && "action" in value ? layouts.actions.find(({ id }) => id === value.action) : undefined;
    return offered && value && "action" in value ? [{ offered, given: value.with, missing: value.missing }] : [];
  });
  const loading = values === undefined;
  // What will stand here is known from what the team wrote: the names of its facts, those of the thing it opens on, its buttons.
  const awaited = loading ? [...new Set(found.flatMap(({ block }) => ("facts" in block ? Object.entries(block.facts).map(([name, field]) => (typeof field === "object" && "title" in field && field.title) || name) : "entity" in block ? (layouts.entities[block.entity]?.facts ?? []).map(({ label }) => label) : [])))] : [];
  const offers = loading ? found.filter(({ block }) => "action" in block || "link" in block).length : 0;
  const waiting = found.flatMap(({ value }) => (value && "entity" in value && value.asks ? [value] : []));
  const silent = found.flatMap(({ value }) => (value && "entity" in value && value.problem ? [value] : []))[0];
  // Of several things, which one is told too.
  const problem = silent && (things.length > 1 ? `${silent.name}: ${silent.problem}` : silent.problem);
  const rows = [
    ...waiting.flatMap(({ entity }) => layouts.entities[entity]?.facts ?? []).filter(({ label }) => !said.has(label)).map(({ label }): [string, ReactNode] => [label, <Hole key={label} w={96} />]),
    // Next to why the app said nothing, a dash would say that it did.
    ...facts.filter(({ value, thing, hidden }) => !silent || hidden || thing || (value !== null && value !== undefined && value !== "")).map(({ label, thing, hidden, ...value }): [string, ReactNode] => [label, hidden ? "Hidden" : thing ? <Thing {...thing}>{nameOf(thing)}</Thing> : written(value.value, value)]),
    ...others.map((thing): [string, ReactNode] => [layouts.entities[thing.entity]?.title ?? spoken(thing.entity), <Thing key={thing.id} {...thing} />]),
  ];
  return (
    <Block
      kind={KINDS[screen.screen] ?? "find"}
      title={loading && kindOf && !piece.title ? <Hole w={96} /> : title}
      meta={lead?.asks ? lead.id : undefined}
      link={lead?.id ? <Go to={toOf({ is: "entity", of: lead.entity, id: lead.id }).to} /> : undefined}
      footer={links.length || buttons.length ? <>{buttons.map(({ offered, given, missing }) => <Press key={offered.id} offered={offered} given={given} missing={missing} />)}{toLinks(links)}</> : offers > 0 ? Array.from({ length: offers }, (_, i) => <Hole key={i} w={132} as="control" />) : undefined}
    >
      {loading ? awaited.length > 0 && <Pairs waiting={awaited} /> : rows.length ? <Pairs rows={rows} /> : problem ? null : lead?.hidden ? <Pad>Hidden: it says who someone is.</Pad> : null}
      {problem && <Pad>{problem}</Pad>}
    </Block>
  );
}
const KINDS: Partial<Record<Subject["screen"], Kind>> = { run: "run", request: "service", issue: "issue", entity: "find", home: "home", dashboard: "boards", log: "logs", step: "traces" };

/** A button of the team's own. It asks what it must, runs in their app, and says on itself what came of it. */
export function Press({ offered, given, missing = [] }: { offered: Offered; given: Record<string, unknown>; missing?: readonly string[] }) {
  const { env } = useScope();
  const act = useAct(pressButtonFn);
  const forget = useForget();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const { id, title, confirm, ask: asks, may } = offered;
  // An action says all that it takes. What the page gives is not asked again.
  const questions = Object.entries(asks).filter(([name]) => !Object.hasOwn(given, name));
  const press = () => act.mutate({ id, env, input: { ...given, ...typed } }, { onSuccess: () => { setOpen(false); forget(); } });
  if (!may) return null;
  const said = act.isSuccess ? act.data.says : act.isError ? errorText(act.error) : null;
  return (
    <>
      <Button kind="secondary" working={act.isPending && !open} disabled={missing.length > 0} title={missing.length ? `This one does not say its ${missing.map((name) => spoken(name).toLowerCase()).join(", ")}.` : undefined} onClick={() => (questions.length || confirm ? setOpen(true) : press())}>{title}</Button>
      {said && !open && <span role={act.isError ? "alert" : "status"}>{said}</span>}
      <Dialog open={open} onOpenChange={setOpen} kind="run" title={title} description={confirm} actions={<><Button kind="quiet" onClick={() => setOpen(false)}>Keep it as it is</Button><Button kind="primary" working={act.isPending} onClick={press}>{title}</Button></>}>
        {questions.map(([name, field]) => <Question key={name} name={name} field={field} value={typed[name] ?? ""} onChange={(value) => setTyped((now) => ({ ...now, [name]: value }))} />)}
        {act.isError && <p role="alert">{errorText(act.error)}</p>}
      </Dialog>
    </>
  );
}

function Question({ name, field, value, onChange }: { name: string; field: FieldsJson[string]; value: string; onChange: (value: string) => void }) {
  const label = ("title" in field && field.title) || spoken(name);
  if (field.kind === "choice") return <Select label={label} options={field.values.map((each) => ({ value: each, label: each }))} value={value} onChange={onChange} />;
  return <Field label={label} value={value} onChange={(event) => onChange((event.target as HTMLInputElement).value)} inputMode={["number", "money", "duration"].includes(field.kind) ? "decimal" : undefined} />;
}

// ── Questions ────────────────────────────────────────────────────────────────────────────────────────────────────────

function useAsked(items: readonly { at: readonly (string | number)[]; asks: unknown }[], subject: Subject) {
  const client = useQueryClient();
  const { env, from, to } = useScope();
  const { layouts } = useLayouts();
  const scope = { env, from, to };
  const about = subject.id ? subject : undefined;
  return useQueries({
    queries: items.map(({ at: place, asks }) => {
      const question = { asks, subject: about, env };
      const last = () => client.getQueriesData<Told>({ queryKey: askKey(question) }).findLast(([, data]) => data)?.[1];
      return { queryKey: askKey(question, layouts.version, place, from, to), queryFn: () => ask(place, about, scope), placeholderData: last, staleTime: 10_000 };
    }),
  });
}

const nameOfSource = (signals: Readonly<Record<string, { title?: string }>>, from: string) => signals[from]?.title ?? spoken(from.replace(/^(metric|probe):/, ""));
const titleOf = (signals: Readonly<Record<string, { title?: string }>>, { ask: asked, title }: PanelJson) => {
  if (title) return title;
  if ("$sql" in asked) return "SQL";
  const source = nameOfSource(signals, asked.from);
  return "measure" in asked && asked.measure !== "count" ? `${source}, ${measureName(asked).toLowerCase()}` : source;
};

/** A count of none is nothing too. An answer that failed is not. */
const has = (answer: Told) => (answer.state === "measured" ? answer.data.shape !== "one" || Boolean(answer.data.value) : answer.state === "failed");

/** Numbers that follow each other, in ruled cells. */
export function Numbers({ piece, subject }: { piece: Of<"figures">; subject: Subject }) {
  const { layouts } = useLayouts();
  const asked = useAsked(piece.items.map(({ at: place, block }) => ({ at: place, asks: block.ask })), subject);
  useTells(asked.every(({ data }) => data) ? asked.some(({ data }) => has(data!)) : undefined);
  const sources = new Set(piece.items.map(({ block }) => ("from" in block.ask ? block.ask.from : "")));
  const [only] = sources.size === 1 ? sources : [];
  const figures = piece.items.map(({ block }, i): Figure | FigureToCome => {
    const { data: answer, error } = asked[i]!;
    const label = block.title ?? (only && "measure" in block.ask ? measureName(block.ask) : titleOf(layouts.signals, block));
    if (!answer && !error) return { id: String(i), label, ...(block.note && { note: true }) };
    const { value, note } = figureOf(answer, error);
    return { id: String(i), label, value, note: note ?? block.note };
  });
  // Figures about several things need no name of their own: each one has its label.
  if (!only && !piece.title) return <div className={css.wide}><Figures label="Figures" figures={figures} /></div>;
  const kind = subject.screen === "home" || subject.screen === "dashboard" ? "chart" : KINDS[subject.screen];
  return <Block kind={kind} title={piece.title ?? nameOfSource(layouts.signals, only!)}><Figures label={piece.title ?? "Figures"} figures={figures} /></Block>;
}
function figureOf(answer: Told | undefined, error: unknown): { value: string; note?: string } {
  if (!answer) return { value: "–", note: errorText(error) };
  if (answer.state === "failed") return { value: "–", note: answer.problem.says };
  if (answer.state === "no data") return { value: "–", note: NOTHING[answer.because] };
  return answer.data.shape === "one" ? { value: written(answer.data.value, answer.means) } : { value: "–" };
}

/** One question, drawn the way its answer asks for: a trend, a ranking, or the events. */
export function Panel({ piece, subject }: { piece: Of<"panel">; subject: Subject }) {
  const { layouts } = useLayouts();
  const { block } = piece;
  const span = piece.span as 3 | 4 | 6 | 12;
  if ("events" in block) return <Asked at={piece.at} asks={block.events} subject={subject} span={span} title={piece.title ?? nameOfSource(layouts.signals, block.events.from)} />;
  if ("ask" in block) return <Asked at={piece.at} asks={block.ask} subject={subject} span={(block.span as 3 | undefined) ?? span} title={titleOf(layouts.signals, block)} panel={block} />;
  if ("entity" in block) return <Block span={span} kind="find" title={layouts.entities[block.entity]?.title ?? spoken(block.entity)} link={<Go to={`/entities/${encodeURIComponent(block.entity)}`} />}><Pad>Every one the app spoke of.</Pad></Block>;
  if ("dashboard" in block) return <Block span={span} kind="boards" title={layouts.dashboards[block.dashboard]?.title ?? spoken(block.dashboard)} link={<Go to={toOf({ is: "dashboard", id: block.dashboard }).to} />} />;
  if ("flow" in block) return <FlowBlock id={block.flow} span={span} />;
  if ("component" in block) return <OwnBlock piece={piece} block={block} subject={subject} span={span} />;
  return null;
}

type Component = Extract<BlockJson, { component: string }>;
/** Its questions are answered before it is drawn, so it never has to say that it waits. */
function OwnBlock({ piece, block, subject, span }: { piece: Of<"panel">; block: Component; subject: Subject; span: 3 | 4 | 6 | 12 }) {
  const questions = Object.entries(block.props).filter(([, given]) => "ask" in given).map(([name, given]) => ({ name, at: [...piece.at, "props", name], asks: given }));
  const asked = useAsked(questions, subject);
  const filled = useFilled(subject, true);
  const title = piece.title ?? spoken(block.component);
  const wrong = asked.find(({ data }) => data && data.state !== "measured")?.data;
  if (wrong) return <Block span={span} kind="class" title={title}><Empty>{wrong.state === "failed" ? wrong.problem.says : wrong.state === "no data" ? NOTHING[wrong.because] : ""}</Empty></Block>;
  const own = filled.data?.[at(piece.at)];
  const ready = own && "props" in own && asked.every(({ data }) => data);
  return <Frame name={block.component} title={title} span={span} props={ready ? { ...own.props, ...Object.fromEntries(questions.map(({ name }, i) => [name, (asked[i]!.data as Extract<Told, { state: "measured" }>).data])) } : undefined} />;
}

type FlowStep = { name: string; reached: number; running: number; stuck: number; failed: number };
const step = columnsOf<FlowStep>();
const STEPS: Columns<FlowStep> = [
  step.accessor("name", { id: "name", header: "Step", meta: { width: "minmax(0, 1fr)" } }),
  step.accessor("reached", { id: "reached", header: "Reached", cell: (cell) => num(cell.getValue()), meta: { width: "90px", align: "end" } }),
  step.accessor("running", { id: "running", header: "On the way", cell: (cell) => (cell.getValue() ? num(cell.getValue()) : ""), meta: { width: "100px", align: "end", phone: false } }),
  step.accessor("stuck", { id: "stuck", header: "Stuck", cell: (cell) => (cell.getValue() ? <State tone="bad">{num(cell.getValue())}</State> : ""), meta: { width: "84px" } }),
  step.accessor("failed", { id: "failed", header: "Failed", cell: (cell) => (cell.getValue() ? <State tone="bad">{num(cell.getValue())}</State> : ""), meta: { width: "84px", phone: false } }),
];
/** A column where nothing ever happened says nothing: it leaves its room to the names. */
const flowColumns = (steps: readonly FlowStep[]) => STEPS.flatMap(({ id }) => (!(id === "running" || id === "failed") || steps.some((one) => one[id] > 0) ? [id!] : []));
/** Where the things a flow follows are, step by step. */
export function FlowBlock({ id, span }: { id: string; span: 3 | 4 | 6 | 12 }) {
  const asked = useScoped(flowBlockFn, { id });
  const { data } = asked;
  const plan = usePlan(`flow ${id}`, data ? { title: data.title, columns: flowColumns(data.steps) } : undefined, { title: spoken(id), columns: ["name", "reached", "stuck"] });
  const columns = STEPS.filter((one) => plan.columns.includes(one.id!));
  return (
    <Block span={span} kind="steps" title={plan.title} meta={data?.usual ? `usually ${fms(data.usual)}` : undefined}>
      <Answer of={asked} waiting={<Table label={plan.title} fit columns={columns} rows={undefined} rowId={() => ""} empty={null} />}>{(flow) => (flow ? <Table label={flow.title} fit columns={columns} rows={flow.steps} rowId={({ name }) => name} share={({ reached }) => (flow.started ? reached / flow.started : 0)} empty="It has no step" /> : <Empty>This flow is not in the version that is live</Empty>)}</Answer>
    </Block>
  );
}

function Asked({ at: place, asks, subject, span, title, panel }: { at: readonly (string | number)[]; asks: unknown; subject: Subject; span: 3 | 4 | 6 | 12; title: string; panel?: PanelJson }) {
  const [asked] = useAsked([{ at: place, asks }], subject);
  useTells(asked!.data && has(asked!.data));
  const trend = panel && "over" in panel.ask;
  return (
    <Block span={span} kind={kindOf(panel)} title={title} meta={panel?.note}>
      <Answer of={asked!} waiting={<ToCome title={title} isChart={Boolean(trend)} />}>
        {(answer) => {
          if (answer.state === "failed") return <Empty>{answer.problem.says}</Empty>;
          if (answer.state === "no data") return <None title={title} isChart={Boolean(trend)}>{NOTHING[answer.because]}</None>;
          return <Drawn data={answer.data} told={answer} title={title} as={panel?.as} />;
        }}
      </Answer>
    </Block>
  );
}

/** What a list is about, by the name of its first field: agents, providers, releases. */
const ABOUT: Record<string, Kind> = { agent: "agent", model: "module", provider: "provider", host: "provider", carrier: "provider", customer: "person", account: "person", person: "person", user: "person", release: "release", version: "release", worker: "worker", route: "service", service: "service", job: "queue", queue: "queue", error: "issue", reason: "issue" };
function kindOf(panel: PanelJson | undefined): Kind | undefined {
  if (!panel || "over" in panel.ask) return "chart";
  if ("rows" in panel.ask) return "logs";
  return "by" in panel.ask ? ABOUT[panel.ask.by?.[0]?.toLowerCase() ?? ""] : "chart";
}

const labelOf = (by: Readonly<Record<string, string | null>>, fields: Told["fields"]) => Object.entries(by).map(([name, value]) => (value === null ? without(spoken(name)) : written(value, fields[name]))).join(" · ");

export function Drawn({ data, told, title, as }: { data: Data; told: Pick<Told, "means" | "fields">; title: string; as?: PanelJson["as"] }) {
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const shades = useShades();
  const write = (value: number | null) => written(value, told.means);
  if (data.shape === "one") return <><Kept title={title} as={{ is: "one" }} /><Figures label={title} figures={[{ id: "one", label: title, value: write(data.value) }]} /></>;
  if (data.shape === "time") {
    // A level, such as memory, is what it is at each moment: an hour of it is no more than a minute of it.
    const adds = !told.means.kind || (told.means.kind !== "duration" && told.means.kind !== "reading" && told.means.unit !== "%");
    const start = data.series[0]?.points[0]?.at ?? from;
    const highest = Math.max(...data.series.flatMap(({ points }) => points.map(({ value }) => value ?? 0)));
    const names = data.series.slice(0, 8).map(({ by }) => labelOf(by, told.fields) || title);
    const tones = names.length === 1 ? [1 as const] : shades(names);
    const share = told.means.unit === "%" && highest > 40 && highest <= 100;
    const kind = as === "bars" ? "bars" : adds && data.series.length === 1 ? "count" : "line";
    return (
      <ChartGroup period={[start, to]} now={custom ? undefined : to} onZoom={zoom}>
        <Kept title={title} as={{ is: "chart", kind, names }} />
        <Chart title={title} kind={kind} start={start} step={data.step} max={share ? 100 : undefined} height={HIGH} format={write} formatTick={tickOf(told.means)} series={data.series.slice(0, 8).map(({ points }, i) => ({ id: String(i), label: names[i]!, tone: tones[i]!, values: points.map(({ value }) => value), fill: data.series.length === 1 }))} />
      </ChartGroup>
    );
  }
  if (data.shape === "groups") {
    const top = Math.max(...data.groups.map(({ value }) => value ?? 0), 0);
    return <><Kept title={title} as={{ is: "groups" }} /><Groups title={title} rows={data.groups.map(({ by, value }, i) => ({ id: String(i), name: labelOf(by, told.fields), value: write(value), part: top ? (value ?? 0) / top : 0 }))} /></>;
  }
  return <><Kept title={title} as={{ is: "rows" }} /><Rows rows={data.rows} fields={told.fields} title={title} /></>;
}
const precisely = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? clock(at, "second") : exactly(at));

/** The events themselves. One that is part of a trace opens it. */
function Rows({ rows, fields, title }: { rows: Record<string, unknown>[]; fields: Told["fields"]; title: string }) {
  const { layouts } = useLayouts();
  const go = useGo();
  const column = columnsOf<Record<string, unknown>>();
  const names = Object.keys(rows[0] ?? {}).filter((name) => name !== "at" && name !== "trace");
  const lengths = Object.fromEntries(names.map((name) => [name, Math.max(name.length, ...rows.map((row) => String(written(row[name] as string, fields[name])).length))]));
  const longest = names.toSorted((a, b) => lengths[b]! - lengths[a]!)[0];
  const thingOf = (name: string, value: unknown) => (fields[name]?.kind === "id" && value ? (thingAt(layouts.entities, name, String(value)) ?? (Object.hasOwn(layouts.entities, name) ? { entity: name, id: String(value) } : undefined)) : undefined);
  const things = rows.slice(0, SHOWN).flatMap((row) => names.flatMap((name) => thingOf(name, row[name]) ?? []));
  const nameOf = useNames(things);
  const columns: Columns<Record<string, unknown>> = [
    column.accessor((row) => row.at, { id: "at", header: "When", cell: (cell) => precisely(cell.getValue() as number), meta: { width: "132px", phone: "96px" } }),
    // The room goes to the sentences: each text by how long it runs here, and the longest takes what is left.
    ...names.map((name, i) => column.accessor((row) => row[name], { id: name, header: spoken(name), cell: (cell) => {
      const value = cell.getValue() as string | number | null;
      const thing = thingOf(name, value);
      return thing ? <Thing {...thing}>{nameOf(thing)}</Thing> : fields[name]?.kind === "id" ? <Ident>{written(value)}</Ident> : written(value, fields[name]);
    }, meta: { ...(NUMBERS.has(fields[name]?.kind ?? "") && { align: "end" as const }), width: name === longest ? "minmax(120px, 1fr)" : `${Math.min(280, Math.max(90, lengths[name]! * 8 + 40))}px`, ...((i > 1 || lengths[longest!]! > 24) && name !== longest && { phone: false as const }) } })),
  ];
  useColumns(title, columns);
  if (!rows.length) return <Empty>None in this period</Empty>;
  return <Table label={title} fit columns={columns} rows={rows.map((row, i) => ({ ...row, _id: i }))} rowId={(row) => String(row._id)} onOpen={rows.some(({ trace }) => trace) ? (id) => rows[Number(id)]!.trace && go(`/traces/${String(rows[Number(id)]!.trace)}`) : undefined} most={SHOWN} empty="None in this period" />;
}
const SHOWN = 8;
