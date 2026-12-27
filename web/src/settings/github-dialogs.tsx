import { useState, type ReactNode } from "react";
import { chooseRepositoryFn, disconnectGithubFn, type githubFn, githubRepositoriesFn } from "../fns/github.ts";
import { Answer, Button, ButtonLink, Confirm, Field, Hole, MenuItem, Nothing, Select } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { namedProject } from "../lib/project.ts";
import { useDo } from "./again.tsx";
import { Comment } from "./comment.tsx";
import { UNREADABLE } from "./company.ts";
import form from "./form.module.css";
import { Divide, Facts, FormDialog, ReadDialog, Shown } from "./form.tsx";
import { date, inWords } from "./words.ts";

export type Github = Awaited<ReturnType<typeof githubFn>>;
export type Connected = NonNullable<Github["connected"]>;

/** A link carries no header, so the address says which project it is for. */
const leaving = (organisation = "") => `/api/github/new?${new URLSearchParams({ ...(namedProject() && { project: namedProject()! }), ...(organisation && { organisation }) })}`;

/** GitHub makes the App, under the person's own name or their organisation's. What it may do there is said before. */
export function ConnectGithub({ problem, onClose }: { problem: string; onClose: () => void }) {
  const [owner, setOwner] = useState<"me" | "organisation">("organisation");
  const [name, setName] = useState("");
  const [missing, setMissing] = useState(false);
  const send = () => { if (owner === "organisation" && !name.trim()) setMissing(true); else location.assign(leaving(owner === "organisation" ? name.trim() : "")); };
  return (
    <FormDialog title="Connect GitHub" save="Go to GitHub" wrong={problem} onSave={send} onClose={onClose}>
      <Select label="The repository belongs to" options={[{ value: "organisation", label: "An organisation" }, { value: "me", label: "Me" }]} value={owner} onChange={setOwner} />
      {owner === "organisation" && <Field label="Organisation" autoFocus autoComplete="off" placeholder="comptoir-lune" error={missing ? "Its name in the address on GitHub" : undefined} value={name} onValueChange={(text: string) => { setName(text); setMissing(false); }} />}
      <Divide />
      <Facts rows={[["Vigie writes", "Checks and one comment on a pull request"], ["It reads", "The code and its commits"], ["Where", "The repositories you choose"], ["Its key", "Kept on this server, sealed"]]} />
    </FormDialog>
  );
}

/** The key of the App was sealed with another secret of this server, and GitHub gives it once: another App takes its place. */
export function LostApp({ mayConnect, ask, onConnect, onClose }: { mayConnect: boolean; ask: ReactNode; onConnect: () => void; onClose: () => void }) {
  return <ReadDialog title="GitHub" onClose={onClose} actions={mayConnect ? <Button kind="primary" onClick={onConnect}>Connect again</Button> : ask}><Shown label="The key of the App" tone="bad">{UNREADABLE}</Shown></ReadDialog>;
}

/** The App is there, and may open several repositories, or none yet. */
export function ChooseRepository({ app, problem = "", onClose }: { app: NonNullable<Github["app"]>; problem?: string; onClose: () => void }) {
  const asked = useFn(githubRepositoriesFn, undefined, { refetchInterval: false });
  const [id, setId] = useState("");
  const choose = useDo(chooseRepositoryFn);
  const repositories = asked.data ?? [];
  const picked = id || String(repositories[0]?.id ?? "");
  const more = <ButtonLink render={<a href={leaving()} />}>Allow another on GitHub</ButtonLink>;
  if (!repositories.length) return (
    <ReadDialog title="Choose the repository" onClose={onClose} wrong={problem} actions={asked.data && <ButtonLink kind="primary" render={<a href={leaving()} />}>Allow one on GitHub</ButtonLink>}>
      <Answer of={asked} waiting={<Shown label="Repository"><Hole w={168} /></Shown>}>{() => <p className={form.quiet}>{`${app.name} may open no repository yet`}</p>}</Answer>
    </ReadDialog>
  );
  return (
    <>
      <FormDialog title="Choose the repository" save="Use it" working={choose.working} wrong={choose.wrong || problem} onSave={() => choose.run({ id: Number(picked) }, onClose)} onClose={onClose}>
        <Select label="Repository" options={repositories.map((one) => ({ value: String(one.id), label: one.name }))} value={picked} onChange={setId} />
        <span>{more}</span>
      </FormDialog>
      {choose.again}
    </>
  );
}

export function RepositoryDialog({ github: { app, mayChange, mayConnect }, connected, onChoose, onClose }: { github: Github; connected: Connected; onChoose: () => void; onClose: () => void }) {
  const { repository, address, private: isPrivate, by, at, problem } = connected;
  const [asking, setAsking] = useState(false);
  const leave = useDo(disconnectGithubFn);
  const canMend = problem?.isShutOut && mayConnect;
  return (
    <>
      <ReadDialog title={repository} onClose={onClose} more={mayChange && <>{mayConnect && app && <MenuItem onSelect={onChoose}>Choose another</MenuItem>}<MenuItem onSelect={() => setAsking(true)}>Disconnect</MenuItem></>} actions={canMend ? <ButtonLink kind="primary" render={<a href={leaving()} />}>Install it again</ButtonLink> : <Button kind="primary" onClick={onClose}>Done</Button>}>
        {problem && <Shown label={`Since ${inWords(problem.at)}`} tone="bad">{problem.says}</Shown>}
        <Shown label="On GitHub" action={<ButtonLink render={<a href={address} target="_blank" rel="noreferrer" />}>Open</ButtonLink>}>{address.replace("https://", "")}</Shown>
        <Facts rows={[["Read by", isPrivate ? "Who may open it" : "Anyone, so names stay in Vigie"], app && ["App", <a key="app" className={form.link} href={app.address} target="_blank" rel="noreferrer">{app.name}</a>], ["Connected", `${date(at)}, by ${by}`]]} />
      </ReadDialog>
      <Confirm open={asking} onOpenChange={(open) => { setAsking(open); leave.reset(); }} title={`Disconnect ${repository}?`} action="Disconnect" keep="Keep" working={leave.working} onConfirm={() => leave.run(undefined as never, onClose)}>
        {leave.wrong || "Vigie says nothing more on its pull requests. What it wrote stays there, and so does the App until you delete it on GitHub."}{!leave.wrong && !mayConnect && " Only an owner or an admin can connect it again."}
      </Confirm>
      {leave.again}
    </>
  );
}

export function LastSaid({ last: { number, at, address, says }, onClose }: { last: NonNullable<Connected["last"]>; onClose: () => void }) {
  return (
    <ReadDialog title={`On #${number}, ${inWords(at)}`} onClose={onClose} actions={<ButtonLink kind="primary" render={<a href={address} target="_blank" rel="noreferrer" />}>Open on GitHub</ButtonLink>}>
      {says ? <Comment>{says}</Comment> : <Nothing>Only a check, no comment</Nothing>}
    </ReadDialog>
  );
}

/** The code that the settings of the server name. It is shown in one project, so nobody reads the code of another. */
export function NamedCode({ code: { name, project, setting }, onClose }: { code: NonNullable<Github["code"]>; onClose: () => void }) {
  return (
    <ReadDialog title="Code of the server" onClose={onClose} actions={<Button kind="primary" onClick={onClose}>Done</Button>}>
      <Facts rows={[[name.startsWith("/") ? "Folder" : "Repository", <span key="name" className={form.mono}>{name}</span>], ["Shown in", project ?? "No project"], !project && ["Setting", <span key="set" className={form.mono}>{setting ? `VIGIE_SOURCE_PROJECT=${setting} names none` : "VIGIE_SOURCE_PROJECT is empty"}</span>]]} />
    </ReadDialog>
  );
}
