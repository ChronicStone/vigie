import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import type { ProjectRow } from "@server/api/projects-page.ts";
import { editProjectFn, setProjectArchivedFn } from "../fns/people.ts";
import { projectsPageFn, readDefinitionsAgainFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Card, Code, Confirm, Empty, Hole, Ident, Measure, ObjectHeader, Opens, Parts, Read, Rows, Select, Sheet, Tag, Value, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import { projectHere, projects } from "../lib/project.ts";
import { count, times, upperFirst } from "../lib/say.ts";
import type { RootSearch } from "../lib/scope.ts";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { ReadDialog } from "../settings/form.tsx";
import { EnvironmentDialog, NewEnvironment, RenameProject } from "../settings/project-dialogs.tsx";
import { PeopleHere } from "../settings/project-people.tsx";
import { CardToCome, Choice } from "../settings/to-come.tsx";
import { counted, seen } from "../settings/words.ts";
import { PageName } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

export const Route = createFileRoute("/_app/settings/projects/$slug")({
  // Everything on screen is about one project: the page of a project is read in that one.
  beforeLoad: ({ params: { slug }, search }) => {
    if (projects().length > 1 && projectHere()?.slug !== slug && projects().some((one) => one.slug === slug)) throw redirect({ to: ".", search: { ...(search as RootSearch), project: slug, env: undefined, svc: undefined } as never });
  },
  component: ProjectPage,
});

function ProjectPage() {
  const { slug } = Route.useParams();
  const may = useShellData().data?.me.may ?? [];
  // Whoever may only give access to it sees who has it, and nothing of how it is run.
  const isGiver = may.includes("project-access:manage") && !may.includes("project:manage");
  const asked = useFn(projectsPageFn, undefined, { enabled: !isGiver });
  if (isGiver) return <Parts><ObjectHeader kind="boards" as="text" name={projectHere()?.name ?? slug}><Read>{slug}</Read></ObjectHeader><PeopleHere key={slug} /></Parts>;
  return (
    <Answer of={asked} waiting={<Page key={slug} slug={slug} mayGive={may.includes("project-access:manage")} />}>
      {({ projects: all, canCreate, code }) => {
        const project = all.find((one) => one.slug === slug);
        if (!project) return <Empty action={<ButtonLink render={<Go to="/settings/projects" />}>Projects</ButtonLink>}>There is no such project here</Empty>;
        return <Page key={slug} slug={slug} project={project} canCreate={canCreate} code={code.files > 0 && project === all[0] ? code : undefined} mayGive={may.includes("project-access:manage")} />;
      }}
    </Answer>
  );
}

type Environment = ProjectRow["environments"][number];
type Files = Awaited<ReturnType<typeof projectsPageFn>>["code"];
const MAY = [{ value: "off", label: "Nothing" }, { value: "read", label: "Read" }, { value: "write", label: "Read and change" }] as const;
/** What an environment sends, and which of its services send the most. */
const SHOWN = 6;
function Received({ of, half, onOpen }: { of: Environment | undefined; half: boolean; onOpen: () => void }) {
  const { label = "", day = 0, last = 0, services } = of ?? {};
  const others = services && services.length - SHOWN;
  return (
    <Block span={half ? 6 : 12} kind="service" title={of ? upperFirst(label) : <Hole w={40} />} called={label || "Environments"} meta={of && last > 0 && seen(last)} actions={of && <Button onClick={onOpen}>Open</Button>}>
      {of && !day ? <Empty>Nothing yet</Empty> : <>
        <Measure value={of && count(day, "short")} label="events a day" />
        <Rows bare size="name" first={2} most={SHOWN + 1} label={`Services of ${label}`} columns={SERVICES} rows={services && [...services.slice(0, SHOWN), ...(others! > 0 ? [{ name: `${times(others!, "other")}`, day: services.slice(SHOWN).reduce((sum, one) => sum + one.day, 0) }] : [])]} rowId={({ name }) => name} />
      </>}
    </Block>
  );
}
const SERVICES: Column<Environment["services"][number]>[] = [
  { head: "Service", width: "minmax(0, 1fr)", cell: ({ name }) => <b className={form.strong}>{name}</b> },
  { head: "Events a day", width: "88px", align: "end", cell: ({ day }) => count(day, "short") },
];

type Known = { project: ProjectRow; canCreate: boolean; /** The files belong to the server: they are said once, with its first project. */ code: Files | undefined };
function Page({ slug, project, canCreate, code, mayGive }: { slug: string; mayGive: boolean } & (Known | { project?: undefined; canCreate?: undefined; code?: undefined })) {
  const plan = usePlan(`project ${slug}`, project && { archives: Boolean(canCreate && project.canArchive), code: code !== undefined, environments: project.environments.length, gives: mayGive }, { archives: false, code: false, environments: 1, gives: false });
  const gives = project ? mayGive : plan.gives;
  const { id = "", agents, archived, environments } = project ?? {};
  // The frame of the page knows the projects by their names.
  const name = project?.name ?? projects().find((one) => one.slug === slug)?.name;
  const [opened, setOpened] = useState<"rename" | "add" | "archive" | "code" | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const change = useDo(editProjectFn);
  const archive = useDo(setProjectArchivedFn);
  const close = () => setOpened(null);
  const environment = environments?.find((one) => one.key === key);
  if (archived) return (
    <Parts>
      {name && <PageName up={null}>{name}</PageName>}
      <ObjectHeader kind="boards" as="text" name={name} tag={<Tag tone="quiet">Archived</Tag>} actions={canCreate && <Button working={archive.working} onClick={() => archive.run({ id, archived: false })}>Bring it back</Button>}><Read>{slug}</Read></ObjectHeader>
      {archive.wrong && <p className={form.refused} role="alert">{archive.wrong}</p>}
      {archive.again}
    </Parts>
  );
  const shown = environments ?? Array.from({ length: plan.environments }, () => undefined);
  return (
    <Sheet>
      {name && <PageName up={null}>{name}</PageName>}
      <Block kind="module" title={<Ident>{slug}</Ident>} called={slug} actions={<><Button onClick={() => setOpened("rename")}>Rename</Button>{plan.archives && <Button onClick={() => setOpened("archive")}>Archive</Button>}<Button onClick={() => setOpened("add")}>Add an environment</Button></>} />
      {shown.map((one, i) => <Received key={one?.key ?? i} of={one} half={shown.length > 1} onOpen={() => setKey(one!.key)} />)}
      {environments?.length === 0 && <Block kind="service" title="Environments"><Empty>No environment yet</Empty></Block>}
      {gives && <Parts span={8}><PeopleHere key={slug} /></Parts>}
      <Parts span={gives ? 4 : 12}>
        <Block kind="agent" title="Agents">
          <Card><Value name="May at most">{!agents ? <Choice /> : <Select label={`Agents may at most, in ${name}`} hideLabel options={MAY} value={agents} onChange={(next) => change.run({ id, agents: next })} disabled={change.working} />}</Value></Card>
          {change.wrong && <p className={form.refused} role="alert">{change.wrong}</p>}
        </Block>
        {!project && plan.code && <Block kind="file" title="In code"><CardToCome n={1} mark={null} side={40} state={48} /></Block>}
        {code && <Block kind="file" title="In code"><Card size="fact"><Opens name="Definitions" side={counted(code.files, "file")} state={code.failed.length ? `${code.failed.length} failed` : "All read"} tone={code.failed.length ? "bad" : "lit"} onOpen={() => setOpened("code")} /></Card></Block>}
      </Parts>
      {project && opened === "rename" && <RenameProject project={project} onClose={close} />}
      {project && opened === "add" && <NewEnvironment project={project} onClose={close} />}
      {opened === "code" && code && <Definitions code={code} onClose={close} />}
      {project && environment && <EnvironmentDialog key={environment.key} project={project} environment={environment} onClose={() => setKey(null)} />}
      <Confirm open={opened === "archive"} onOpenChange={(next) => { if (!next) close(); archive.reset(); }} title={`Archive ${name}?`} action="Archive" keep="Keep" working={archive.working} onConfirm={() => archive.run({ id, archived: true }, close)}>
        {archive.wrong || "Its keys stop working now. Its data stays until it is too old, and you can bring it back."}
      </Confirm>
      {change.again}{archive.again}
    </Sheet>
  );
}

/** What the app keeps beside its own code. One that fails leaves the others as they are. */
function Definitions({ code: { files, failed, canRead }, onClose }: { code: Files; onClose: () => void }) {
  const read = useDo(readDefinitionsAgainFn);
  return (
    <>
      <ReadDialog title="Definitions" onClose={onClose} wrong={read.wrong} actions={<>{canRead && <Button working={read.working} onClick={() => read.run(undefined as never)}>Read again</Button>}<Button kind="primary" onClick={onClose}>Done</Button></>}>
        <p className={form.quiet}>{failed.length ? `${failed.length} of ${counted(files, "file")} failed` : `${counted(files, "file")} read`}</p>
        {failed.map(({ file, error }) => <div key={file} className={form.change}><code><Read>{file}</Read></code><div className={form.code}><Code lang="bash">{error}</Code></div></div>)}
      </ReadDialog>
      {read.again}
    </>
  );
}
