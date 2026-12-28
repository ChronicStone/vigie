import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { rolesPageFn } from "../fns/settings.ts";
import { Answer, Block, HeldBy, Hole, RightCells, Sheet, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { NewRole } from "../settings/role-dialogs.tsx";
import { familiesOf, heldBy, type Role, type Roles } from "../settings/roles.ts";
import { BarNew } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/settings/roles/")({
  // Links made before a role had a page.
  validateSearch: z.object({ role: z.string().optional().catch(undefined) }),
  beforeLoad: ({ search: { role } }) => { if (role) throw redirect({ to: "/settings/roles/$id", params: { id: role } }); },
  component: RolesPage,
});

function RolesPage() {
  const asked = useFn(rolesPageFn, undefined, { refetchInterval: false });
  const [adds, setAdds] = useState(false);
  const go = useGo();
  // Those that Vigie comes with, until this organisation has its own.
  const { n } = usePlan("roles", asked.data && { n: asked.data.roles.length }, { n: 8 });
  const page = (data?: Roles) => (
    <Sheet>
      <BarNew whole onPress={() => setAdds(true)}>Add a role</BarNew>
      {data ? data.roles.map((role) => <OneRole key={role.id} role={role} data={data} />) : Array.from({ length: n }, (_, i) => <OneRole key={i} />)}
      {data && adds && <NewRole data={data} onClose={() => setAdds(false)} onMade={(id) => go(`/settings/roles/${id}`)} />}
    </Sheet>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}

/** What it may do, in cells, and who has it. */
function OneRole({ role, data }: { role: Role; data: Roles } | { role?: undefined; data?: undefined }) {
  return (
    <Block span={3} kind="roles" called={role?.name ?? "Roles"} title={role?.name ?? <Hole w={72} />} link={role && <Go to={`/settings/roles/${role.id}`} />} meta={role ? `${role.permissions.length} of ${data.rights.length}` : <Hole w={48} />}>
      <RightCells small families={familiesOf(role?.permissions ?? [])} />
      <HeldBy names={role?.names}>{role ? heldBy(role, data.keys) : <Hole w={26} as="figure" />}</HeldBy>
    </Block>
  );
}
