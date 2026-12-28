import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { rolesPageFn } from "../fns/settings.ts";
import { Answer, Block, Card, Has, Hole, Opens, Parts, PixelIcon, Rows, usePlan, type Column } from "../kit/index.ts";
import { useSlim, useWide } from "../kit/media.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import form from "../settings/form.module.css";
import { NewRole } from "../settings/role-dialogs.tsx";
import { groupOf, GROUPS, heldBy, RIGHTS, type Right, type Role, type Roles } from "../settings/roles.ts";
import { CardToCome } from "../settings/to-come.tsx";
import { BarNew } from "../shell/bar.tsx";
import { useShellData } from "../shell/data.ts";

export const Route = createFileRoute("/_app/settings/roles/")({
  // Links made before a role had a page.
  validateSearch: z.object({ role: z.string().optional().catch(undefined) }),
  beforeLoad: ({ search: { role } }) => { if (role) throw redirect({ to: "/settings/roles/$id", params: { id: role } }); },
  component: RolesPage,
});

/** So many roles side by side, and a right still has room for its words. */
const [FIT, FIT_WIDE] = [8, 12];

function RolesPage() {
  const asked = useFn(rolesPageFn, undefined, { refetchInterval: false });
  const mayAdd = useShellData().data?.me.may.includes("roles:manage");
  const [adds, setAdds] = useState(false);
  const go = useGo();
  const [isSlim, isWide] = [useSlim(), useWide()];
  // The six that Vigie comes with, until this organisation has its own.
  const { n } = usePlan("roles", asked.data && { n: asked.data.roles.length }, { n: 6 });
  const isGrid = !isSlim && n <= (isWide ? FIT_WIDE : FIT);
  const page = (data?: Roles) => (
    <Parts>
      {mayAdd && <BarNew onPress={() => setAdds(true)}>Add a role</BarNew>}
      <Block list title={isGrid ? "Rights" : "Roles"}>
        {isGrid ? <Rights data={data} n={n} /> : !data ? <CardToCome n={n} mark={null} state={64} /> : <Card>{data.roles.map((role) => <Opens key={role.id} name={role.name} state={heldOf(role, data)} render={<Go to={`/settings/roles/${role.id}`} />} />)}</Card>}
      </Block>
      {data && adds && <NewRole data={data} onClose={() => setAdds(false)} onMade={(id) => go(`/settings/roles/${id}`)} />}
    </Parts>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

const heldOf = (role: Role, { mine }: Roles) => (role.id === mine ? <span className={form.asks}>You</span> : heldBy(role));

/** Every right down, every role across: what one role may do, and which of two to give, is read without opening anything. */
function Rights({ data, n }: { data: Roles | undefined; n: number }) {
  const rights = data?.rights ?? RIGHTS;
  const columns: Column<Right>[] = [
    { head: "Right", title: <><PixelIcon kind="roles" head />Rights</>, width: "minmax(200px, 1fr)", cell: ({ says }) => says },
    ...(data?.roles ?? Array.from({ length: n }, () => undefined)).map((role, i): Column<Right> => ({
      head: role?.name ?? `Role ${i + 1}`,
      title: role ? <Go className={form.link} to={`/settings/roles/${role.id}`}>{role.name}</Go> : <Hole w={48} />,
      under: role ? heldOf(role, data!) : <Hole w={56} />,
      width: "minmax(70px, 78px)",
      cell: ({ id, says }) => (role ? <Has on={role.permissions.some((held) => held === id)}>{`${role.name}: ${says}`}</Has> : null),
    })),
  ];
  return <Rows stood label="What each role may do" size="line" band={groupOf} columns={columns} rows={GROUPS.flatMap((group) => rights.filter((right) => groupOf(right) === group))} rowId={({ id }) => id} />;
}
