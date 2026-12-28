import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import type { ProjectRow } from "@server/api/projects-page.ts";
import { editProjectFn, setProjectArchivedFn } from "../fns/people.ts";
import { projectsPageFn, readDefinitionsAgainFn } from "../fns/settings.ts";
import { Answer, Button, ButtonLink, Card, Code, type Column, Confirm, Head, Nothing, Opens, CardPart, Cards, PixelIcon, Read, Rows, Select, usePlan, Value } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go } from "../lib/go.tsx";
import { projectHere, projects } from "../lib/project.ts";
import { count } from "../lib/say.ts";
import type { RootSearch } from "../lib/scope.ts";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { ReadDialog } from "../settings/form.tsx";
import { EnvironmentDialog, NewEnvironment, RenameProject } from "../settings/project-dialogs.tsx";
import { PeopleHere } from "../settings/project-people.tsx";
import { CardToCome, Chosen } from "../settings/to-come.tsx";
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
  const may = useShellData().data?.me.may;
  const { gives, runs } = usePlan("one project", may && { gives: may.includes("project-access:manage"), runs: may.includes("project:manage") }, { gives: true, runs: true });
  // Whoever may only give access to it sees who has it, and nothing of how it is run.
  const isGiver = gives && !runs;
  const asked = useFn(projectsPageFn, undefined, { enabled: !isGiver });
  if (isGiver) return <Cards><Head name={projectHere()?.name ?? slug} under={slug} /><PeopleHere key={slug} /></Cards>;
  return (
    <Answer of={asked} waiting={<Page key={slug} slug={slug} mayGive={gives} />}>
      {({ projects: all, canCreate, code }) => {
        const project = all.find((one) => one.slug === slug);
        if (!project) return <Nothing action={<ButtonLink render={<Go to="/settings/projects" />}>Projects</ButtonLink>}>There is no such project here</Nothing>;
        return <Page key={slug} slug={slug} project={project} canCreate={canCreate} code={code.files > 0 && project === all[0] ? code : undefined} mayGive={gives} />;
      }}
    </Answer>
  );
}

type Environment = ProjectRow["environments"][number];
type Files = Awaited<ReturnType<typeof projectsPageFn>>["code"];
const MAY = [{ value: "off", label: "Nothing" }, { value: "read", label: "Read" }, { value: "write", label: "Read and change" }] as const;
const ENVIRONMENTS: Column<Environment>[] = [
  { head: "Environment", width: "minmax(0, 1.4fr)", slim: "minmax(0, 1fr)", cell: ({ label }) => <b className={form.strong}>{label}</b> },
  { head: "Services", width: "minmax(0, 1fr)", slim: false, cell: ({ services }) => services },
  { head: "Events a day", width: "minmax(0, 1fr)", slim: "104px", cell: ({ day }) => count(day, "short") },
  { head: "Last", width: "minmax(0, 0.8fr)", slim: "96px", cell: ({ last }) => (last ? seen(last) : "Nothing yet") },
];

type Known = { project: ProjectRow; canCreate: boolean; /** The files belong to the server: they are said once, with its first project. */ code: Files | undefined };
function Page({ slug, project, canCreate, code, mayGive }: { slug: string; mayGive: boolean } & (Known | { project?: undefined; canCreate?: undefined; code?: undefined })) {
  const plan = usePlan(`project ${slug}`, project && { archives: Boolean(canCreate && project.canArchive), code: code !== undefined }, { archives: false, code: false });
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
    <Cards>
      <PageName>{name}</PageName>
      <Head name={name} under={`${slug}, archived`}>{canCreate && <Button working={archive.working} onClick={() => archive.run({ id, archived: false })}>Bring it back</Button>}</Head>
      {archive.wrong && <p className={form.refused} role="alert">{archive.wrong}</p>}
      {archive.again}
    </Cards>
  );
  return (
    <Cards grows>
      <PageName>{name}</PageName>
      <Head name={name} under={slug}><Button onClick={() => setOpened("rename")}>Rename</Button>{plan.archives && <Button onClick={() => setOpened("archive")}>Archive</Button>}</Head>
      <CardPart title="Environments" act={<Button kind="act" onClick={() => setOpened("add")}>Add an environment</Button>}>
        {!environments || environments.length ? <Rows label={`Environments of ${slug}`} columns={ENVIRONMENTS} rows={environments} rowId={(one) => one.key} open={(one) => () => setKey(one.key)} /> : <Nothing>No environment yet</Nothing>}
      </CardPart>
      <CardPart title="Agents">
        <Card><Value name="May at most">{!agents ? <Chosen w={112} /> : <Select quiet label={`Agents may at most, in ${name}`} hideLabel options={MAY} value={agents} onChange={(next) => change.run({ id, agents: next })} disabled={change.working} />}</Value></Card>
        {change.wrong && <p className={form.refused} role="alert">{change.wrong}</p>}
      </CardPart>
      {mayGive && <PeopleHere key={slug} />}
      {!project && plan.code && <CardPart title="In code"><CardToCome n={1} mark={<PixelIcon kind="file" size={18} plain />} side={40} state={48} /></CardPart>}
      {code && <CardPart title="In code"><Card><Opens mark={<PixelIcon kind="file" size={18} plain={!code.failed.length} bad={code.failed.length > 0} />} name="Definitions" side={counted(code.files, "file")} state={code.failed.length ? `${code.failed.length} failed` : "All read"} tone={code.failed.length ? "bad" : "quiet"} onOpen={() => setOpened("code")} /></Card></CardPart>}
      {project && opened === "rename" && <RenameProject project={project} onClose={close} />}
      {project && opened === "add" && <NewEnvironment project={project} onClose={close} />}
      {opened === "code" && code && <Definitions code={code} onClose={close} />}
      {project && environment && <EnvironmentDialog key={environment.key} project={project} environment={environment} onClose={() => setKey(null)} />}
      <Confirm open={opened === "archive"} onOpenChange={(next) => { if (!next) close(); archive.reset(); }} title={`Archive ${name}?`} action="Archive" keep="Keep" working={archive.working} onConfirm={() => archive.run({ id, archived: true }, close)}>
        {archive.wrong || "Its keys stop working now. Its data stays until it is too old, and you can bring it back."}
      </Confirm>
      {change.again}{archive.again}
    </Cards>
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
