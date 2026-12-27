import { can, reach } from "../access/can.ts";
import { PERMISSIONS, type ProjectPermission } from "../access/permissions.ts";
import { labelOf } from "../access/environment-words.ts";
import { type Environment, type OpenProject, projectsFor } from "../access/projects.ts";
import { type Access } from "../access/types.ts";
import { authDb } from "../state/auth-db.ts";
import { suggest } from "../contract/suggest.ts";
import { Forbidden, refuse } from "./refuse.ts";
import { type Call } from "./tool.ts";

export type Where = { project: OpenProject; environment: string };

const spoken = ({ label }: Environment) => label;
/** The environment of a call, or another of its project, in the words of the pages: "Test", never the key its events carry. An agent may ask with either. */
export const environmentSaid = ({ project, environment }: Pick<Call, "project" | "environment">, other = environment) => labelOf(authDb, project, other);

/** The project and the environment of a call, once it is known that every right it needs holds there. A refusal lists the places where it would work. */
export function placeFor(access: Access, needs: readonly ProjectPermission[], asked: { project?: string; environment?: string }): Where {
  const needed = needs[0] ?? "telemetry:read";
  const projects = projectsFor(authDb, access);
  if (!projects.length) throw new Forbidden("Nobody has given you access to a project yet.", "Ask an owner of this Vigie.", needed);
  const project = asked.project ? projects.find(({ id, slug, name }) => [id, slug, name].includes(asked.project!)) : projects.length === 1 ? projects[0] : (projects.find(({ id }) => id === "default") ?? undefined);
  if (!project) return refuse(asked.project ? `There is no project "${asked.project}" you may open.` : "Say which project.", `You may open: ${projects.map(({ slug }) => slug).join(", ")}.`);

  const missing = needs.find((permission) => !reach(access, permission).some((scope) => scope.project === null || scope.project === project.id));
  if (missing) throw new Forbidden(`You may not do this in ${project.name}. It needs this right: ${PERMISSIONS[missing].says}.`, "The person who connected you can change what you may do in Settings.", missing, { project: project.id });

  const open = project.environments.filter(({ key }) => needs.every((permission) => can(access, permission, { project: project.id, environment: key })));
  const may = `You may use: ${open.map(spoken).join(", ") || "none"}.`;
  if (!asked.environment) {
    if (!open[0]) throw new Forbidden("There is no environment where you may do this.", undefined, needed, { project: project.id });
    return { project, environment: open[0].key };
  }
  const named = environmentNamed(asked.environment, project.environments);
  if (!named) return refuse(`There is no environment "${asked.environment}" you may use.`, may);
  if (!open.includes(named)) throw new Forbidden(`You may not do this in ${spoken(named)}.`, may, needed, { project: project.id, environment: named.key });
  return { project, environment: named.key };
}

/** By its key, its label, or the long form of either: "production" is Prod. */
function environmentNamed(text: string, among: readonly Environment[]) {
  const said = text.trim().toLowerCase();
  const names = (each: Environment) => [each.key.toLowerCase(), each.label.toLowerCase()];
  const exact = among.find((each) => names(each).includes(said));
  if (exact) return exact;
  const longer = said.length < 3 ? [] : among.filter((each) => names(each).some((name) => name.length >= 3 && (said.startsWith(name) || name.startsWith(said))));
  return longer.length === 1 ? longer[0] : undefined;
}

/** Whether something else may be read here too, for a tool that answers with less instead of refusing. */
export const mayHere = (access: Access, permission: ProjectPermission, where: { project: string; environment: string }) => can(access, permission, where);

export const noSuch = (kind: string, name: string, known: Iterable<string>) => refuse(`There is no ${kind} "${name}" here.`, suggest(name, known));
