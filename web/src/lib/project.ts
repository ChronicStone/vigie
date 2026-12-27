import { queryClient } from "./api.ts";
import { environments, setEnvironments, type Environment, type RootSearch } from "./scope.ts";

export interface Project { id: string; slug: string; name: string; environments: Environment[] }

/** Every project this person may read, and the one on screen. The address names it, so a link opens the same for everybody. */
let all: readonly Project[] = [];
let here: Project | undefined;
export const projects = () => all;
export const projectHere = () => here;
/** What a call to the server says: nothing while there is one project. */
export const namedProject = () => (all.length > 1 ? here?.slug : undefined);

/** Before any page asks for its data. What was read of another project is forgotten. */
export function openProject(known: readonly Project[], named: string | undefined) {
  const next = known.find(({ slug, id }) => slug === named || id === named) ?? known[0];
  if (here && next && here.id !== next.id) queryClient.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== "session-environments" });
  all = known;
  here = next;
  setEnvironments(next?.environments ?? []);
}

/** What the address names and this person cannot open: another one stands in for it, and its numbers must not be read under that name. */
export function strangerIn({ project, env }: Pick<RootSearch, "project" | "env">): { kind: "project" | "environment"; name: string } | null {
  if (!here) return null;
  if (project !== undefined && project !== here.slug && project !== here.id) return { kind: "project", name: project };
  if (env !== undefined && !environments().some(({ key }) => key === env)) return { kind: "environment", name: env };
  return null;
}
