import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { turned } from "../access/right-list.tsx";
import { deleteRoleFn, editRoleFn } from "../fns/people.ts";
import { rolesPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Confirm, Hole, MenuChoice, MenuItem, NothingYet, RightLines, Select, Sheet } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { NewRole, RenameRole } from "../settings/role-dialogs.tsx";
import { groupOf, GROUPS, heldBy, isForKeys, isOffered, RIGHTS, type Role, type Roles } from "../settings/roles.ts";
import { BarMenu, BarNew, BarTools, PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/roles/$id")({ component: RolePage });

const ROLES = { label: "Roles", to: "/settings/roles" };

function RolePage() {
  const { id } = Route.useParams();
  const asked = useFn(rolesPageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const role = data.roles.find((one) => one.id === id);
        return role ? <Page key={id} id={id} role={role} data={data} /> : <Sheet><PageName up={ROLES}>Gone</PageName><Block kind="roles" title="Role"><NothingYet icon="roles" action={<ButtonLink render={<Go to="/settings/roles" />}>All roles</ButtonLink>}>This role is gone</NothingYet></Block></Sheet>;
      }}
    </Answer>
  );
}

const ALONE = "";
const KINDS = { Read: "find", Change: "agent", Project: "module", Organisation: "company" } as const;

/** What one role may do, a block per family of rights, and another role beside it when somebody wonders which of the two to give. */
function Page({ id, role, data }: { id: string } & ({ role: Role; data: Roles } | { role?: undefined; data?: undefined })) {
  const go = useGo();
  const isNarrow = useNarrow();
  const [beside, setBeside] = useState(ALONE);
  const [opened, setOpened] = useState<"name" | "copy" | "delete" | null>(null);
  const change = useDo(editRoleFn);
  const drop = useDo(deleteRoleFn);
  const other = data?.roles.find((one) => one.id === beside);
  const close = () => setOpened(null);
  const compared = [{ value: ALONE, label: isNarrow ? "Nothing" : "Compare" }, ...(data?.roles ?? []).filter((one) => one.id !== id).map((one) => ({ value: one.id, label: one.name }))];
  const holders = role && heldBy(role, data.keys);
  // Only those who manage people have a list of them to open.
  const isListed = Boolean(role?.names?.length);
  return (
    <Sheet>
      <PageName up={ROLES} tag={isListed ? undefined : holders}>{role?.name}</PageName>
      <BarTools>
        {isNarrow ? (
          <BarMenu>
            {isListed && <MenuItem onSelect={() => go("/settings/people", { role: id })}>{holders!}</MenuItem>}
            {role?.canChange && <><MenuItem onSelect={() => setOpened("name")}>Rename</MenuItem><MenuItem onSelect={() => setOpened("delete")}>Delete</MenuItem></>}
            <MenuChoice label="Compare with" options={compared} value={beside} onChange={setBeside} />
          </BarMenu>
        ) : (
          <>
            {isListed && <ButtonLink render={<Go to="/settings/people" search={{ role: id }} />}>{holders!}</ButtonLink>}
            <Select label="Compare with" hideLabel options={compared} value={beside} onChange={setBeside} />
            {role?.canChange && <><Button onClick={() => setOpened("name")}>Rename</Button><Button onClick={() => setOpened("delete")}>Delete</Button></>}
          </>
        )}
      </BarTools>
      {!(role && isForKeys(role)) && <BarNew kind="secondary" whole onPress={() => setOpened("copy")}>Copy</BarNew>}
      {GROUPS.map((group) => {
        const rights = (data?.rights ?? RIGHTS).filter((right) => groupOf(right) === group);
        const has = (one: Role, right: string) => one.permissions.some((held) => held === right);
        return (
          <Block key={group} span={6} kind={KINDS[group]} title={group} meta={role ? `${rights.filter((right) => has(role, right.id)).length} of ${rights.length}` : <Hole w={40} />} footer={group === GROUPS[0] && change.wrong && <p className={form.refused} role="alert">{change.wrong}</p>} ruled>
            <RightLines
              label={`${group}, ${role?.name ?? "one role"}`}
              roles={other && role && [role.name, other.name]}
              working={change.working}
              rows={rights.map((right) => ({
                id: right.id, says: right.says,
                has: role && [role, ...(other ? [other] : [])].map((one) => has(one, right.id)),
                onChange: role?.canChange && isOffered(right, role.level) ? (on: boolean) => change.run({ id, name: role.name, says: role.says, permissions: turned(role.permissions, right.id, on) }) : undefined,
              }))}
            />
          </Block>
        );
      })}
      {role && opened === "name" && <RenameRole role={role} onClose={close} />}
      {role && opened === "copy" && <NewRole data={data} from={role} onClose={close} onMade={(made) => go(`/settings/roles/${made}`)} />}
      {role && <Confirm open={opened === "delete"} onOpenChange={(open) => { if (!open) close(); drop.reset(); }} title={`Delete ${role.name}?`} action="Delete" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, () => go("/settings/roles"))}>{drop.wrong || "Nobody can be given it any more."}</Confirm>}
      {change.again}{drop.again}
    </Sheet>
  );
}
