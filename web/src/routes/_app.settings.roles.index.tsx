import { createFileRoute, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "@web/lib/search.ts";
import { rolesPageFn } from "../fns/settings.ts";
import { Answer, Button, Card, Opens, CardPart, Cards, usePlan } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { Go, useGo } from "../lib/go.tsx";
import { NewRole } from "../settings/role-dialogs.tsx";
import { heldBy, type Roles } from "../settings/roles.ts";
import { CardToCome } from "../settings/to-come.tsx";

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
  // The six that Vigie comes with, until this organisation has its own.
  const { n } = usePlan("roles", asked.data && { n: asked.data.roles.length }, { n: 6 });
  const page = (data?: Roles) => (
    <Cards>
      <CardPart title="Roles" act={<Button kind="act" onClick={() => setAdds(true)}>Add a role</Button>}>
        {!data ? <CardToCome n={n} mark={null} side={44} state={64} /> : <Card>{data.roles.map((role) => <Opens key={role.id} name={role.name} side={`${role.permissions.length} of ${data.rights.length} rights`} state={heldBy(role)} render={<Go to={`/settings/roles/${role.id}`} />} />)}</Card>}
      </CardPart>
      {data && adds && <NewRole data={data} onClose={() => setAdds(false)} onMade={(id) => go(`/settings/roles/${id}`)} />}
    </Cards>
  );
  return <Answer of={asked} waiting={page()}>{page}</Answer>;
}
