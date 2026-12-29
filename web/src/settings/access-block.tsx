import { type ReactNode, useState } from "react";
import type { Held } from "@server/access/grants.ts";
import { changeReachFn } from "../fns/settings.ts";
import { Block, Button, Hole, Menu, MenuCheck, MenuItem, MenuLine, RightCells, Select, Setting, usePlan } from "../kit/index.ts";
import { Go } from "../lib/go.tsx";
import { type Access as Accesses, pieceOf, type Project, readAccess, type RoleName, type Roles, rolesIn, whereOf, withRole, writeAccess } from "./access.ts";
import { useDo } from "./again.tsx";
import form from "./form.module.css";
import { FormDialog } from "./form.tsx";
import { ownOf } from "./people.ts";
import { familiesOf, RIGHTS } from "./roles.ts";
import { date } from "./words.ts";

const [NONE, SEVERAL] = ["", "*"];
/** The projects to come, beside the ids of those there are. */
const NEXT = "next";
/** With more projects than this, those where it is the same as everywhere else are one row. */
const FEW = 8;

type AccessProps = { to: { person: string } | { team: string }; held: readonly Held[]; data: { projects: readonly Project[]; roles: readonly RoleName[] }; /** Beside its name: whose it is. */ meta?: ReactNode; /** What else went wrong on the page. */ wrong?: ReactNode; /** A row after the role. */ children?: ReactNode };
/** Undefined `held`: it waits, with as many places as the last time. */
export function AccessBlock({ to, held, data, meta, wrong, children }: Partial<AccessProps> & Pick<AccessProps, "to">) {
  const { places, more } = usePlan(PLACES, undefined, FIRST);
  if (held && data) return <Access to={to} held={held} data={data} meta={meta} wrong={wrong}>{children}</Access>;
  return (
    <Block kind="lock" title={titleOf(to)} meta={meta} under={meta !== undefined}>
      <Setting {...sizeOf(to)} name="Role"><Hole w={176} as="control" /></Setting>
      {children}
      {Array.from({ length: places }, (_, i) => <Setting {...sizeOf(to)} key={i} name={<Hole w={96 + ((i * 31) % 43)} />}><Hole w={176} as="control" /></Setting>)}
      {more && <div className={form.more}><Hole w={128} /></div>}
    </Block>
  );
}
const PLACES = "places of access";
const FIRST = { places: 2, more: false };
const titleOf = (to: AccessProps["to"]) => ("team" in to ? "Gives" : "Access");
const sizeOf = (to: AccessProps["to"]) => ("team" in to ? { tall: true } : { snug: true });

/** The widest of the roles they have, and what it lets them do. */
export function RoleBlock({ held, roles }: { held: readonly Held[] | undefined; roles: readonly RoleName[] | undefined }) {
  const role = roles?.find(({ id }) => id === held?.[0]?.role.id);
  const permissions = role?.permissions ?? [];
  return (
    <Block kind="roles" called="Role" title={!held ? <Hole w={80} /> : (role?.name ?? "No role")} link={role && <Go to={`/settings/roles/${role.id}`} />} meta={held ? `${permissions.length} of ${RIGHTS.length}` : <Hole w={48} />}>
      <RightCells families={familiesOf(permissions)} />
    </Block>
  );
}

/** Which role, and where. One row per project, the environments ticked in it. Each change is saved as it is made. */
function Access({ to, held, data, meta, wrong, children }: AccessProps) {
  const { projects, roles } = data;
  const isTeam = "team" in to;
  const own = ownOf(held, isTeam ? "team" : "person");
  const given = held.filter((one) => !own.includes(one));
  const save = useDo(changeReachFn);
  const size = sizeOf(to);
  const [whole, setWhole] = useState(false);
  const [each, setEach] = useState<string | null>(null);
  // A role chosen before any place is: nothing is given until one is ticked.
  const [meant, setMeant] = useState<string | null>(null);

  const access = readAccess(own.map(pieceOf), projects, roles);
  const theirs = readAccess(given.map(pieceOf), projects, roles);
  const used = rolesIn(access);
  const byId = (id: string | undefined) => roles.find((role) => role.id === id);
  const org = own.map(({ role }) => byId(role.id)).find((role) => role?.level === "org");
  const role = org?.id ?? (used.length > 1 ? SEVERAL : (used[0] ?? meant ?? NONE));
  const offered = isTeam ? roles.filter(({ id }) => id !== "owner") : roles;
  const put = (next: Accesses) => save.run({ to, reaches: writeAccess(next, projects, roles) });

  const choose = (id: string) => {
    if (id === SEVERAL || id === role) return;
    if (id === NONE) return save.run({ to, reaches: [] });
    // A role of the organisation holds everywhere. Coming from one, so does the next until a place is taken away.
    if (org || byId(id)?.level === "org") return save.run({ to, reaches: [{ role: id, project: null, environments: null }] });
    if (used.length) return put(withRole(access, id));
    if (projects.length === 1) return save.run({ to, reaches: [{ role: id, project: projects[0]!.id, environments: null }] });
    setMeant(id);
  };

  const every = [...new Map(projects.flatMap(({ environments }) => environments.map((one) => [one.key, one] as const))).values()];
  const places = [...projects.map(({ id, name, environments }) => ({ id, name: `In ${name}`, environments, held: access.in[id] ?? {}, theirs: theirs.in[id] ?? {} })), { id: NEXT, name: "In new projects", environments: every, held: access.next, theirs: theirs.next }];
  const asElsewhere = (roles: Roles, { environments }: Pick<Project, "environments">): Roles => Object.fromEntries(environments.flatMap(({ key }) => (roles[key] ? [[key, roles[key]]] : [])));
  const isSame = (place: (typeof places)[number]) => JSON.stringify(place.held) === JSON.stringify(asElsewhere(access.next, place)) && JSON.stringify(place.theirs) === JSON.stringify(asElsewhere(theirs.next, place));
  const folded = whole || projects.length <= FEW ? [] : places.filter((place) => place.id !== NEXT && isSame(place));
  const shown = places.filter((place) => !folded.includes(place)).map((place) => (place.id === NEXT && folded.length ? { ...place, name: "In every other project" } : place));
  // Those that were asked for by hand are not there the next time.
  usePlan(PLACES, whole ? undefined : { places: shown.length, more: folded.length > 0 }, FIRST);
  const change = (id: string, next: Roles) => put(id === NEXT ? { in: { ...access.in, ...Object.fromEntries(folded.map((place) => [place.id, asElsewhere(next, place)])) }, next } : { ...access, in: { ...access.in, [id]: next } });
  const main = used[0] ?? meant ?? (byId("viewer") ? "viewer" : roles[0]!.id);

  const expires = own.find((one) => one.expires)?.expires;
  const open = places.find(({ id }) => id === each);
  return (
    <Block kind="lock" title={titleOf(to)} meta={meta} under={meta !== undefined} footer={(wrong || save.wrong) && <p className={form.refused} role="alert">{wrong || save.wrong}</p>} ruled>
      <Setting {...size} name="Role" side={expires && `To ${date(expires)}`}>
        <Select label="Role" hideLabel disabled={save.working} options={[...(role === NONE || used.length || org ? [{ value: NONE, label: given.length ? "As the team" : "None" }] : []), ...(role === SEVERAL ? [{ value: SEVERAL, label: `${used.length} roles` }] : []), ...offered.map(({ id, name }) => ({ value: id, label: name }))]} value={role} onChange={choose} />
      </Setting>
      {children}
      {shown.map(({ id, name, environments, held: mine, theirs: through }) => {
        const says = rolesHere(mine, role === SEVERAL, roles);
        const reach = Object.keys(mine).length ? `${says}${whereOf(mine, environments)}` : Object.keys(through).length ? "As the team" : "No access";
        return (
          <Setting {...size} key={id} name={name} side={throughOf(given, id, through, roles)}>
            {org ? <span>Every environment</span> : (
              <Menu align="end" trigger={<Button caret disabled={save.working} aria-label={`${name}: ${reach}`}>{reach}</Button>}>
                {environments.map(({ key, label }) => <MenuCheck key={key} on={Boolean(mine[key])} onChange={(on) => change(id, on ? { ...mine, [key]: Object.values(mine)[0] ?? main } : without(mine, key))}>{label}</MenuCheck>)}
                <MenuLine />
                {environments.length > 1 && <MenuItem onSelect={() => change(id, Object.fromEntries(environments.map(({ key }) => [key, mine[key] ?? Object.values(mine)[0] ?? main])))}>Every environment</MenuItem>}
                {Object.keys(mine).length > 0 && <MenuItem onSelect={() => change(id, {})}>No access</MenuItem>}
                <MenuItem onSelect={() => setEach(id)}>One role each</MenuItem>
              </Menu>
            )}
          </Setting>
        );
      })}
      {folded.length > 0 && <div className={form.more}><Button kind="quiet" onClick={() => setWhole(true)}>{`Show all ${projects.length} projects`}</Button></div>}
      {open && <Each key={open.id} title={open.name} environments={open.environments} held={open.held} roles={offered.filter(({ level }) => level === "project")} working={save.working} onClose={() => setEach(null)} onSave={(next) => { change(open.id, next); setEach(null); }} />}
      {save.again}
    </Block>
  );
}

const without = (held: Roles, key: string): Roles => Object.fromEntries(Object.entries(held).filter(([other]) => other !== key));
/** Where roles differ from place to place, each says its own: "Support, prod". */
function rolesHere(held: Roles, differs: boolean, roles: readonly RoleName[]) {
  const names = [...new Set(Object.values(held))].map((id) => roles.find((role) => role.id === id)?.name ?? id);
  return differs && names.length ? `${names.join(" and ")}, ` : "";
}
/** "Shop gives Responder": what they have there without it being theirs. */
function throughOf(given: readonly Held[], project: string, held: Roles, roles: readonly RoleName[]) {
  if (!Object.keys(held).length) return undefined;
  const here = given.filter((one) => one.project === null || one.project.id === project);
  return [...new Map(here.map(({ holder, role, from }) => [`${holder.id}${role.id}`, `${holder.type === "team" ? holder.name : from === "directory" ? "The directory" : "A file"} gives ${roles.find(({ id }) => id === role.id)?.name ?? role.name}`])).values()].join(", ") || undefined;
}

/** For a place where prod and staging are not in the same hands. */
function Each({ title, environments, held, roles, working, onSave, onClose }: { title: string; environments: Project["environments"]; held: Roles; roles: readonly RoleName[]; working: boolean; onSave: (next: Roles) => void; onClose: () => void }) {
  const [next, setNext] = useState(held);
  return (
    <FormDialog title={title} save="Save" working={working} onSave={() => onSave(next)} onClose={onClose}>
      {environments.map(({ key, label }) => <Select key={key} label={label} options={[{ value: NONE, label: "No access" }, ...roles.map(({ id, name }) => ({ value: id, label: name }))]} value={next[key] ?? NONE} onChange={(role) => setNext(role === NONE ? without(next, key) : { ...next, [key]: role })} />)}
    </FormDialog>
  );
}
