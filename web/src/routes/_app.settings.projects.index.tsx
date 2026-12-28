import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useState } from "react";
import { settingsMenuFn } from "../fns/shell.ts";
import { Answer, Block, Button, NothingYet, Sheet } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { projectHere } from "../lib/project.ts";
import { NewProject } from "../settings/project-dialogs.tsx";

export const Route = createFileRoute("/_app/settings/projects/")({ component: Projects });

const to = (slug: string) => <Navigate replace to="/settings/projects/$slug" params={{ slug }} />;

/** Each project has its page: this address leads to the one on screen, which is known before anything is asked. */
function Projects() {
  const here = projectHere()?.slug;
  return here ? to(here) : <First />;
}

/** Nothing is on screen yet for whoever may read no project, and runs one. */
function First() {
  const asked = useFn(settingsMenuFn, undefined, { staleTime: 60_000 });
  const [adds, setAdds] = useState(false);
  const none = (mayAdd: boolean) => <Sheet><Block kind="module" title="Projects"><NothingYet icon="module" action={mayAdd && <Button kind="primary" onClick={() => setAdds(true)}>New project</Button>}>No project yet</NothingYet></Block></Sheet>;
  return <>
    <Answer of={asked} waiting={none(true)}>{({ projects: [first], canCreate }) => (first ? to(first.slug) : none(canCreate))}</Answer>
    {adds && <NewProject onClose={() => setAdds(false)} />}
  </>;
}
