import { useState } from "react";
import { isProjectPermission } from "../access/rights.ts";
import { createRoleFn, editRoleFn } from "../fns/people.ts";
import { Field, Select } from "../kit/index.ts";
import { useDo } from "./again.tsx";
import { FormDialog } from "./form.tsx";
import { isForKeys, isOffered, type Role, type Roles } from "./roles.ts";

const EMPTY = "Fill this in";

/** It starts as another one: what it may do is then ticked on its own page. */
export function NewRole({ data, from, onClose, onMade }: { data: Roles; from?: Role; onClose: () => void; onMade: (id: string) => void }) {
  const known = data.roles.filter((role) => !isForKeys(role));
  const [name, setName] = useState("");
  const [like, setLike] = useState((from ?? known.find(({ id }) => id === "viewer") ?? known.at(-1)!).id);
  const [checked, setChecked] = useState(false);
  const make = useDo(createRoleFn);
  const send = () => {
    setChecked(true);
    if (!name.trim()) return;
    const start = known.find(({ id }) => id === like)!;
    const permissions = data.rights.filter((right) => isOffered(right, "org") && start.permissions.some((held) => held === right.id)).map(({ id }) => id);
    make.run({ name: name.trim(), says: "", permissions, level: permissions.every(isProjectPermission) ? "project" : "org" }, ({ id }) => onMade(id));
  };
  return (
    <>
      <FormDialog title="Add a role" save="Create" working={make.working} wrong={make.wrong} onSave={send} onClose={onClose}>
        <Field label="Name" autoFocus autoComplete="off" placeholder="On call" value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? EMPTY : undefined} />
        <Select label="Starts as" options={known.map(({ id, name: called }) => ({ value: id, label: called }))} value={like} onChange={setLike} />
      </FormDialog>
      {make.again}
    </>
  );
}

export function RenameRole({ role, onClose }: { role: Role; onClose: () => void }) {
  const [name, setName] = useState(role.name);
  const save = useDo(editRoleFn);
  return (
    <>
      <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={onClose} onSave={() => name.trim() && save.run({ id: role.id, name: name.trim(), says: role.says, permissions: [...role.permissions] }, onClose)}>
        <Field label="Name" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : EMPTY} />
      </FormDialog>
      {save.again}
    </>
  );
}
