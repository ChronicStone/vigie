import { createFileRoute, Navigate } from "@tanstack/react-router";
import { settingsMenuFn } from "../fns/settings.ts";
import { Answer, Hole, Nothing, Parts } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { projectHere } from "../lib/project.ts";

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
  return <Answer of={asked} waiting={<Parts><Nothing><Hole w={152} /></Nothing></Parts>}>{({ projects: [first] }) => (first ? to(first.slug) : <Nothing>No project yet</Nothing>)}</Answer>;
}
