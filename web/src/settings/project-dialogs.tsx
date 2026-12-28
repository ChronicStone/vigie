import { useState } from "react";
import type { ProjectRow } from "@server/api/projects-page.ts";
import { addEnvironmentFn, addProjectFn, editEnvironmentFn, editProjectFn } from "../fns/people.ts";
import { Field } from "../kit/index.ts";
import { count } from "../lib/say.ts";
import { useGo } from "../lib/go.tsx";
import { useDo } from "./again.tsx";
import { Facts, FormDialog } from "./form.tsx";
import { moment } from "./words.ts";

const EMPTY = "Fill this in";
/** "Back office" is back-office in addresses. */
export const slugOf = (name: string) => name.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function NewProject({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const go = useGo();
  const add = useDo(addProjectFn);
  const short = slug ?? slugOf(name);
  const send = () => { setChecked(true); if (name.trim() && short) add.run({ name: name.trim(), slug: short }, () => { onClose(); go(`/settings/projects/${short}`); }); };
  return (
    <>
      <FormDialog title="New project" save="Create" working={add.working} wrong={add.wrong} onSave={send} onClose={onClose}>
        <Field label="Name" placeholder="Back office" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={checked && !name.trim() ? EMPTY : undefined} />
        <Field label="In addresses" mono placeholder="back-office" autoComplete="off" spellCheck={false} value={short} onValueChange={(next: string) => setSlug(next)} error={checked && name.trim() && !short ? EMPTY : undefined} />
      </FormDialog>
      {add.again}
    </>
  );
}

/** Its name. What it is called in addresses and in what the application sends stays. */
export function RenameProject({ project, onClose }: { project: ProjectRow; onClose: () => void }) {
  const [name, setName] = useState(project.name);
  const save = useDo(editProjectFn);
  return (
    <>
      <FormDialog title="Rename" save="Save" working={save.working} wrong={save.wrong} onClose={onClose} onSave={() => name.trim() && save.run({ id: project.id, name: name.trim() }, onClose)}>
        <Field label="Name" autoFocus autoComplete="off" value={name} onValueChange={(next: string) => setName(next)} error={name.trim() ? undefined : EMPTY} />
      </FormDialog>
      {save.again}
    </>
  );
}

export function EnvironmentDialog({ project, environment, onClose }: { project: ProjectRow; environment: ProjectRow["environments"][number]; onClose: () => void }) {
  const { key, services, day, last } = environment;
  const [label, setLabel] = useState(environment.label);
  const save = useDo(editEnvironmentFn);
  return (
    <>
      <FormDialog title={environment.label} save="Save" working={save.working} wrong={save.wrong} onClose={onClose} onSave={() => { if (label.trim() === environment.label) onClose(); else if (label.trim()) save.run({ project: project.id, key, label: label.trim() }, onClose); }}>
        <Field label="Name on screen" autoFocus autoComplete="off" value={label} onValueChange={(next: string) => setLabel(next)} error={label.trim() ? undefined : EMPTY} />
        <Facts rows={[["The app sends", key], ["Services", services.length], ["In 24 hours", `${count(day, "short")} events`], ["Last event", last ? moment(last) : "Nothing yet"]]} />
      </FormDialog>
      {save.again}
    </>
  );
}

export function NewEnvironment({ project, onClose }: { project: ProjectRow; onClose: () => void }) {
  const [key, setKey] = useState("");
  const [label, setLabel] = useState("");
  const [checked, setChecked] = useState(false);
  const add = useDo(addEnvironmentFn);
  const send = () => { setChecked(true); if (key.trim()) add.run({ project: project.id, key: key.trim(), label: label.trim() || key.trim(), protected: true }, onClose); };
  return (
    <>
      <FormDialog title="Add an environment" save="Add" working={add.working} wrong={add.wrong} onSave={send} onClose={onClose}>
        <Field label="As the app sends it" mono placeholder="preprod" autoFocus autoComplete="off" spellCheck={false} value={key} onValueChange={(next: string) => setKey(next)} error={checked && !key.trim() ? EMPTY : undefined} />
        <Field label="Name on screen" placeholder={key || "preprod"} autoComplete="off" value={label} onValueChange={(next: string) => setLabel(next)} />
      </FormDialog>
      {add.again}
    </>
  );
}
