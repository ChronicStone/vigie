import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { turned } from "../access/right-list.tsx";
import { deleteRoleFn, editRoleFn } from "../fns/people.ts";
import { rolesPageFn } from "../fns/settings.ts";
import { Answer, Block, Button, ButtonLink, Card, Checkbox, Confirm, Empty, Has, Head, Hidden, Hole, Parts, Rows, Select, Sheet, Value, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { useDo } from "../settings/again.tsx";
import form from "../settings/form.module.css";
import { NewRole, RenameRole } from "../settings/role-dialogs.tsx";
import { groupOf, GROUPS, heldBy, isForKeys, isOffered, RIGHTS, type Right, type Role, type Roles } from "../settings/roles.ts";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/roles/$id")({ component: RolePage });

function RolePage() {
  const { id } = Route.useParams();
  const asked = useFn(rolesPageFn, undefined, { refetchInterval: false });
  return (
    <Answer of={asked} waiting={<Page key={id} id={id} />}>
      {(data) => {
        const role = data.roles.find((one) => one.id === id);
        return role ? <Page key={id} id={id} role={role} data={data} /> : <Empty action={<ButtonLink render={<Go to="/settings/roles" />}>Roles</ButtonLink>}>This role is gone</Empty>;
      }}
    </Answer>
  );
}

const ALONE = "";
const [WIDE, NARROW, ALONE_WIDE] = ["116px", "84px", "40px"];

/** What one role may do, and another role beside it when somebody wonders which of the two to give. */
function Page({ id, role, data }: { id: string } & ({ role: Role; data: Roles } | { role?: undefined; data?: undefined })) {
  const go = useGo();
  const [beside, setBeside] = useState(ALONE);
  const [opened, setOpened] = useState<"name" | "copy" | "delete" | null>(null);
  const change = useDo(editRoleFn);
  const drop = useDo(deleteRoleFn);
  const other = data?.roles.find((one) => one.id === beside);
  const close = () => setOpened(null);
  const has = (one: Role, right: Right) => one.permissions.some((held) => held === right.id);
  const rights = data?.rights ?? RIGHTS;
  const says = (one: Role, right: Right) => <Has on={has(one, right)}>{`${one.name}: ${right.says}`}</Has>;
  const columns: Column<Right>[] = [
    { head: "Right", width: "minmax(0, 1fr)", cell: ({ says: words }) => words },
    { head: role?.name ?? "Has it", width: other ? WIDE : ALONE_WIDE, mid: other ? NARROW : ALONE_WIDE, align: other ? "center" : "end", waits: null, cell: (right) => role && (role.canChange && isOffered(right, role.level) ? <Checkbox on={has(role, right)} disabled={change.working} onChange={(on) => change.run({ id, name: role.name, says: role.says, permissions: turned(role.permissions, right.id, on) })}><Hidden>{right.says}</Hidden></Checkbox> : says(role, right)) },
    ...(other ? [{ head: other.name, width: WIDE, mid: NARROW, align: "center", cell: (right) => says(other, right) } satisfies Column<Right>] : []),
  ];
  return (
    <Sheet>
      {role && <PageName>{role.name}</PageName>}
      <Parts span={5}>
        <Head name={role?.name} under={!role ? <Hole w={72} /> : isForKeys(role) ? "Keys only" : <Go className={form.link} to="/settings/people" search={{ role: role.id }}>{heldBy(role)}</Go>} actions={<>
          {!(role && isForKeys(role)) && <Button onClick={() => setOpened("copy")}>Copy</Button>}
          {role?.canChange && <><Button onClick={() => setOpened("name")}>Rename</Button><Button onClick={() => setOpened("delete")}>Delete</Button></>}
        </>}>
          <Card><Value wide name="Compare with"><Select label="Compare with" hideLabel options={[{ value: ALONE, label: "No other role" }, ...(data?.roles ?? []).filter((one) => one.id !== id).map((one) => ({ value: one.id, label: one.name }))]} value={beside} onChange={setBeside} /></Value></Card>
        </Head>
        {change.wrong && <p className={form.refused} role="alert">{change.wrong}</p>}
      </Parts>
      <Block span={7} kind="roles" title="Rights" meta={role ? `${role.permissions.length} of ${rights.length}` : <Hole w={56} />}>
        <Rows label={`What ${role?.name ?? "it"} may do`} size={role?.canChange ? "check" : "line"} bare={!other} band={groupOf} columns={columns} rows={GROUPS.flatMap((group) => rights.filter((right) => groupOf(right) === group))} rowId={(right) => right.id} />
      </Block>
      {role && opened === "name" && <RenameRole role={role} onClose={close} />}
      {role && opened === "copy" && <NewRole data={data} from={role} onClose={close} onMade={(made) => go(`/settings/roles/${made}`)} />}
      {role && <Confirm open={opened === "delete"} onOpenChange={(open) => { if (!open) close(); drop.reset(); }} title={`Delete ${role.name}?`} action="Delete" keep="Keep" working={drop.working} onConfirm={() => drop.run({ id }, () => go("/settings/roles"))}>{drop.wrong || "Nobody can be given it any more."}</Confirm>}
      {change.again}{drop.again}
    </Sheet>
  );
}
