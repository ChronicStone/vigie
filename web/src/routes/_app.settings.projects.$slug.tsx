import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import type { ProjectRow } from "@server/api/projects-page.ts";
import { editProjectFn, projectPeopleFn, setProjectArchivedFn } from "../fns/people.ts";
import { projectsPageFn, readDefinitionsAgainFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, ChartAfter, ChartGroup, Code, Confirm, Counts, Hole, Measure, MenuItem, NothingYet, Pad, Parts, Read, Select, Setting, Sheet, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useStep } from "../lib/go.tsx";
import { projectHere, projects } from "../lib/project.ts";
import { count, noun, times } from "../lib/say.ts";
import type { RootSearch } from "../lib/scope.ts";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { ReadDialog } from "../settings/form.tsx";
import { EnvironmentDialog, NewEnvironment, RenameProject } from "../settings/project-dialogs.tsx";
import { PeopleHere } from "../settings/project-people.tsx";
import { counted, seen } from "../settings/words.ts";
import { BarMenu, BarNew, BarTools, PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

const search = z.object({ /** The environment that is open. */ environment: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/settings/projects/$slug")({
  // Everything on screen is about one project: the page of a project is read in that one.
  beforeLoad: ({ params: { slug }, search }) => {
    if (projects().length > 1 && projectHere()?.slug !== slug && projects().some((one) => one.slug === slug)) throw redirect({ to: ".", search: { ...(search as RootSearch), project: slug, env: undefined, svc: undefined } as never });
  },
  validateSearch: search,
  component: ProjectPage,
});

function ProjectPage() {
  const { slug } = Route.useParams();
  const may = useShellData().data?.me.may;
  const { gives, runs } = usePlan("one project", may && { gives: may.includes("project-access:manage"), runs: may.includes("project:manage") }, { gives: true, runs: true });
  // Whoever may only give access to it sees who has it, and nothing of how it is run.
  const isGiver = gives && !runs;
  const asked = useFn(projectsPageFn, undefined, { enabled: !isGiver });
  if (isGiver) return <Sheet><PageName up={null}>{projectHere()?.name ?? slug}</PageName><PeopleHere key={slug} /></Sheet>;
  return (
    <Answer of={asked} waiting={<Page key={slug} slug={slug} mayGive={gives} />}>
      {({ projects: all, canCreate, code }) => {
        const project = all.find((one) => one.slug === slug);
        if (!project) return <Sheet><Block kind="module" title="Project"><NothingYet icon="module" action={<ButtonLink render={<Go to="/settings/projects" />}>All projects</ButtonLink>}>There is no such project here</NothingYet></Block></Sheet>;
        return <Page key={slug} slug={slug} project={project} canCreate={canCreate} code={code.files > 0 && project === all[0] ? code : undefined} mayGive={gives} />;
      }}
    </Answer>
  );
}

type Environment = ProjectRow["environments"][number];
type Files = Awaited<ReturnType<typeof projectsPageFn>>["code"];
const MAY = [{ value: "off", label: "Nothing" }, { value: "read", label: "Read" }, { value: "write", label: "Read and change" }] as const;
const DAY = 86_400_000;
const LAST_DAY: [number, number] = [Date.now() - DAY, Date.now()];
const EVENTS = { id: "events", label: "Events", tone: 1 } as const;
/** Three on a line, and the last lines are full: two halves, or four in the place of three and one. */
function spanOf(nth: number, many: number): 3 | 4 | 6 | 12 {
  if (many === 1) return 12;
  const left = many - nth;
  return many % 3 === 2 && left <= 2 ? 6 : many % 3 === 1 && left <= 4 ? 3 : 4;
}
/** Green where a mistake is felt, as in the bar. The others each have a colour of their own. */
const TONES = [1, 7, 6, 8] as const;
/** One environment: how much it sends, from how many services, and when in the last day. */
function One({ name, environment, span, mark }: { /** Known before what it sent. */ name?: string; environment?: Environment; span: 3 | 4 | 6 | 12; mark: (typeof TONES)[number] | "main"}) {
  const { key, label = name, day, services = 0, last, steps } = environment ?? {};
  const chart = { title: "Events, by half hour", kind: "count", quiet: true, axes: false, height: 118 } as const;
  const [from, to] = LAST_DAY;
  return (
    <Block span={span} mark={mark} title={label ?? <Hole w={64} />} link={environment && <Go to="." search={{ environment: key }} />} actions={<span>{last === undefined ? <Hole w={40} /> : last ? seen(last) : "Nothing yet"}</span>}>
      <Measure value={day === undefined ? undefined : count(day, "short")} label="events a day" aside={services > 0 && <><strong>{count(services)}</strong> {noun(services, "service")}</>} />
      <ChartGroup period={LAST_DAY}>{steps ? <ChartAfter {...chart} start={from} step={(to - from) / steps.length} series={[{ ...EVENTS, values: steps }]} /> : <ChartAfter waiting {...chart} series={[EVENTS]} />}</ChartGroup>
    </Block>
  );
}

type Known = { project: ProjectRow; canCreate: boolean; /** The files belong to the server: they are said once, with its first project. */ code: Files | undefined };
function Page({ slug, project, canCreate, code, mayGive }: { slug: string; mayGive: boolean } & (Known | { project?: undefined; canCreate?: undefined; code?: undefined })) {
  // The frame of the page knows the projects, by their names and their environments.
  const known = projects().find((one) => one.slug === slug);
  const plan = usePlan(`project ${slug}`, project && { archives: Boolean(canCreate && project.canArchive), code: code !== undefined, environments: project.environments.map((one) => Boolean(one.protected)) }, { archives: false, code: known === projects()[0], environments: known?.environments.map((one) => Boolean(one.protected)) ?? [true] });
  const { id = "", agents, archived, environments, connected } = project ?? {};
  const name = project?.name ?? known?.name;
  const [opened, setOpened] = useState<"rename" | "add" | "archive" | "code" | null>(null);
  const { environment: key } = Route.useSearch();
  const step = useStep();
  const people = useFn(projectPeopleFn, undefined, { enabled: mayGive, refetchInterval: false }).data?.people.length;
  const { fills } = usePlan(`people of ${slug}`, people === undefined ? undefined : { fills: people <= FEW }, { fills: true });
  const change = useDo(editProjectFn);
  const archive = useDo(setProjectArchivedFn);
  const close = () => setOpened(null);
  const environment = environments?.find((one) => one.key === key);
  if (archived) return (
    <Sheet>
      <PageName up={null}>{name}</PageName>
      <Block kind="pause" title="Archived">
        <NothingYet icon="pause" action={canCreate && <Button kind="primary" working={archive.working} onClick={() => archive.run({ id, archived: false })}>Bring it back</Button>}>Its keys do not work</NothingYet>
        {archive.wrong && <Pad><p className={form.refused} role="alert">{archive.wrong}</p></Pad>}
      </Block>
      {archive.again}
    </Sheet>
  );
  const many = plan.environments.length;
  const others = plan.environments.map((isMain, nth) => (isMain ? "main" : TONES[plan.environments.slice(0, nth).filter((one) => !one).length % TONES.length]!));
  const rest = (
    <>
      <Block fills={fills && !plan.code} kind="agent" title="Agents" meta={connected ?? undefined}>
        <Setting quiet name="May at most">{!agents ? <Hole w={176} as="control" /> : <Select label={`Agents may at most, in ${name}`} hideLabel options={MAY} value={agents} onChange={(next) => change.run({ id, agents: next })} disabled={change.working} />}</Setting>
        {change.wrong && <Pad><p className={form.refused} role="alert">{change.wrong}</p></Pad>}
      </Block>
      {plan.code && <InCode fills={fills} code={code} onOpen={() => setOpened("code")} />}
    </>
  );
  return (
    <>
      <PageName up={null}>{name}</PageName>
      <BarTools><Button onClick={() => setOpened("rename")}>Rename</Button>{plan.archives && <BarMenu><MenuItem onSelect={() => setOpened("archive")}>Archive</MenuItem></BarMenu>}</BarTools>
      <BarNew kind="secondary" onPress={() => setOpened("add")}>Add an environment</BarNew>
      <Sheet>
        {plan.environments.map((_, nth) => <One key={nth} name={known?.environments[nth]?.label} environment={environments?.[nth]} span={spanOf(nth, many)} mark={others[nth]!} />)}
        {!many && <Block kind="antenna" title="Environments"><NothingYet icon="antenna" action={<Button kind="primary" onClick={() => setOpened("add")}>Add an environment</Button>}>No environment yet</NothingYet></Block>}
      </Sheet>
      {mayGive ? <Sheet beside><Parts><PeopleHere key={slug} /></Parts><Parts>{rest}</Parts></Sheet> : <Sheet>{rest}</Sheet>}
      {project && opened === "rename" && <RenameProject project={project} onClose={close} />}
      {project && opened === "add" && <NewEnvironment project={project} onClose={close} />}
      {opened === "code" && code && <Definitions code={code} onClose={close} />}
      {project && environment && <EnvironmentDialog key={environment.key} project={project} environment={environment} onClose={() => step({ environment: undefined })} />}
      <Confirm open={opened === "archive"} onOpenChange={(next) => { if (!next) close(); archive.reset(); }} title={`Archive ${name}?`} action="Archive" keep="Keep" working={archive.working} onConfirm={() => archive.run({ id, archived: true }, close)}>
        {archive.wrong || "Its keys stop working now. Its data stays until it is too old, and you can bring it back."}
      </Confirm>
      {change.again}{archive.again}
    </>
  );
}

/** With more people than this, what stands beside them would be a tall empty block. */
const FEW = 7;
/** As many as stand beside the people. The others are behind Open. */
const FILES = 8;
const rowsOf = ({ read, failed }: Files) => [...failed.map(({ file }) => ({ id: file, name: file, kind: "Did not load", bad: true })), ...read.map(({ file, holds }) => ({ id: file, name: file, kind: holds }))];
function InCode({ fills, code, onOpen }: { fills: boolean; code: Files | undefined; onOpen: () => void }) {
  return (
    <Block fills={fills} kind="file" tone={code?.failed.length ? "bad" : undefined} title="In code" meta={code && times(code.files, "file")} actions={<Button onClick={onOpen}>Open</Button>}>
      <Counts fine label="Files of definitions" rows={code && rowsOf(code).slice(0, FILES)} />
    </Block>
  );
}

/** What the app keeps beside its own code. One that fails leaves the others as they are. */
function Definitions({ code, code: { files, failed, canRead }, onClose }: { code: Files; onClose: () => void }) {
  const read = useDo(readDefinitionsAgainFn);
  return (
    <>
      <ReadDialog title="Definitions" onClose={onClose} wrong={read.wrong} actions={<>{canRead && <Button working={read.working} onClick={() => read.run(undefined as never)}>Read again</Button>}<Button kind="primary" onClick={onClose}>Done</Button></>}>
        <p className={form.quiet}>{failed.length ? `${failed.length} of ${counted(files, "file")} failed` : `${counted(files, "file")} read`}</p>
        {failed.map(({ file, error }) => <div key={file} className={form.change}><code><Read>{file}</Read></code><div className={form.code}><Code lang="bash">{error}</Code></div></div>)}
        {code.read.map(({ file, holds }) => <div key={file} className={form.change}><code><Read>{file}</Read></code><span>{holds}</span></div>)}
      </ReadDialog>
      {read.again}
    </>
  );
}
