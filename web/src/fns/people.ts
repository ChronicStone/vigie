import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isPermission, type Permission } from "@server/access/permissions.ts";
import { addEnvironment, addProject, createRole, createTeam, deleteRole, deleteTeam, editEnvironment, editProject, editRole, nameTeam, setProjectArchived, setTeamMember } from "@server/api/people-admin.ts";
import { placePerson, projectPeople } from "@server/api/project-people.ts";
import { may } from "./auth.ts";

const idIn = z.object({ id: z.string() });
const name = z.string().trim().max(80);
const role = z.object({ name, says: z.string().trim().max(200), permissions: z.array(z.custom<Permission>(isPermission)) });
const mode = z.enum(["off", "read", "write"]);

export const createTeamFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(z.object({ name })).handler(({ data, context }) => createTeam(data.name, context.actor));
export const nameTeamFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn.extend({ name })).handler(({ data, context }) => nameTeam(data, context.actor));
export const deleteTeamFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => deleteTeam(data.id, context.actor));
export const setTeamMemberFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn.extend({ person: z.string(), member: z.boolean() })).handler(({ data, context }) => setTeamMember(data, context.actor));

export const createRoleFn = createServerFn({ method: "POST" }).middleware([may("roles:manage")]).validator(role.extend({ level: z.enum(["org", "project"]) })).handler(({ data, context }) => createRole(data, context.actor));
export const editRoleFn = createServerFn({ method: "POST" }).middleware([may("roles:manage")]).validator(role.extend({ id: z.string() })).handler(({ data, context }) => editRole(data, context.actor));
export const deleteRoleFn = createServerFn({ method: "POST" }).middleware([may("roles:manage")]).validator(idIn).handler(({ data, context }) => deleteRole(data.id, context.actor));

export const projectPeopleFn = createServerFn().middleware([may("project-access:manage")]).handler(({ context }) => projectPeople(context.actor));
/** The place itself is checked there: this only opens the door to those who may do it somewhere. */
export const placePersonFn = createServerFn({ method: "POST" }).middleware([may("project-access:manage")]).validator(z.object({ person: z.string(), role: z.string().nullable(), environments: z.array(z.string()).min(1).nullable() })).handler(({ data, context }) => placePerson(data, context.actor));

export const addProjectFn = createServerFn({ method: "POST" }).middleware([may("projects:create")]).validator(z.object({ name, slug: z.string() })).handler(({ data, context }) => addProject(data, context.actor));
export const editProjectFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn.extend({ name: name.optional(), agents: mode.optional() })).handler(({ data, context }) => editProject(data, context.actor));
export const setProjectArchivedFn = createServerFn({ method: "POST" }).middleware([may("projects:create")]).validator(idIn.extend({ archived: z.boolean() })).handler(({ data, context }) => setProjectArchived(data, context.actor));
export const addEnvironmentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ project: z.string(), key: z.string(), label: name, protected: z.boolean() })).handler(({ data, context }) => addEnvironment(data, context.actor));
export const editEnvironmentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ project: z.string(), key: z.string(), label: name.optional(), protected: z.boolean().optional() })).handler(({ data, context }) => editEnvironment(data, context.actor));
