import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { copyToFn, emptyThereFn, saveBoardFn } from "@web/fns/boards.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { projectHere, projects } from "@web/lib/project.ts";
import { useScope } from "@web/lib/scope.ts";
import { Field, FormDialog, Line, Lines, Select } from "../kit/index.ts";

/** What is asked of a dashboard now and then: it comes when it is opened. */

const doingOf = ({ isPending, error }: { isPending: boolean; error: Error | null }) => ({ working: isPending, wrong: error ? errorText(error) : undefined });

export function Rename({ id, title, onClose }: { id: string; title: string; onClose: () => void }) {
  const [name, setName] = useState(title);
  const [tried, setTried] = useState(false);
  const save = useAct(saveBoardFn);
  const keep = () => {
    if (!name.trim()) return setTried(true);
    if (name.trim() === title) return onClose();
    save.mutate({ id, title: name }, { onSuccess: onClose });
  };
  return (
    <FormDialog title="Rename" kind="boards" save="Rename" doing={doingOf(save)} onSave={keep} onClose={onClose}>
      <Field label="Name" value={name} error={tried && !name.trim() ? "Give it a name" : undefined} onValueChange={(next: string) => setName(next)} />
    </FormDialog>
  );
}

/** Which charts would have nothing to draw there is said before the copy is made. */
export function CopyTo({ id, onClose }: { id: string; onClose: () => void }) {
  const others = projects().filter((one) => one.id !== projectHere()?.id);
  const { from, to } = useScope();
  const [chosen, setChosen] = useState(others[0]!.id);
  const project = others.find((one) => one.id === chosen)!;
  const env = project.environments[0]?.key;
  const copy = useAct(copyToFn);
  const go = useGo();
  const empty = useQuery({ queryKey: ["empty-there", id, chosen, env], enabled: env !== undefined, queryFn: () => emptyThereFn({ data: { id, project: chosen, env: env!, from, to } }), staleTime: Infinity }).data ?? [];
  const make = () => copy.mutate({ id, project: chosen }, { onSuccess: (made) => { onClose(); go(`/dashboards/${made.id}`, { project: project.slug, env }); } });
  return (
    <FormDialog title="Copy to a project" kind="boards" save="Copy" doing={doingOf(copy)} onSave={make} onClose={onClose}>
      <Select label="Project" options={others.map(({ id: value, name }) => ({ value, label: name }))} value={chosen} onChange={setChosen} />
      {empty.length > 0 && <Lines headed={{ count: empty.length }} label="No data there">{empty.map((title, i) => <Line key={i} name={title} />)}</Lines>}
    </FormDialog>
  );
}
