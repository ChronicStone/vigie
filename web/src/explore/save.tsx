import { useState } from "react";
import type { AskJson } from "../../../sdk/json/index.ts";
import { boardQuestionFn, exploreKeptFn, makeMetricFn, saveQuestionFn } from "@web/fns/explore-page.ts";
import { errorText, useAct, useFn } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { Button, Field, FormDialog, IconButton, Menu, MenuItem, Select, toast } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { BarMenu, BarTools } from "../shell/bar.tsx";

type Question = Parameters<typeof boardQuestionFn>[0]["data"]["question"];
type Keeping = { /** What it is called until somebody says. */ name: string; onClose: () => void };
const NEW = "new";
const NAMELESS = "Give it a name";
const doingOf = ({ isPending, error }: { isPending: boolean; error: Error | null }) => ({ working: isPending, wrong: error ? errorText(error) : undefined });

/** Puts what is drawn on a dashboard. */
export function ToBoard({ name: first, at, question, onClose }: Keeping & { /** What the address holds. */ at: string; question: Question }) {
  const boards = useFn(exploreKeptFn, undefined).data?.boards;
  const [name, setName] = useState(first);
  const [chosen, setChosen] = useState<string>();
  const [called, setCalled] = useState("");
  const [tried, setTried] = useState(false);
  const board = useAct(boardQuestionFn);
  const go = useGo();
  const where = chosen ?? boards?.[0]?.id ?? NEW;
  const isNew = where === NEW;
  const save = () => {
    if (!boards) return;
    if (!name.trim() || (isNew && !called.trim())) return setTried(true);
    board.mutate({ in: "dashboard", name, at, question, ...(isNew ? { called } : { dashboard: where }) }, { onSuccess: ({ id }) => { toast(`Added to ${isNew ? called : boards.find((one) => one.id === where)?.title}`); onClose(); if (isNew) go(`/dashboards/${id}`); } });
  };
  return (
    <FormDialog title="Add to a dashboard" kind="boards" save="Add" doing={doingOf(board)} onSave={save} onClose={onClose}>
      <Field label="Name" value={name} error={tried && !name.trim() ? NAMELESS : undefined} onValueChange={(next: string) => setName(next)} />
      <Select label="Dashboard" options={[...(boards ?? []).map(({ id, title: label }) => ({ value: id, label })), { value: NEW, label: "A new one" }]} value={where} onChange={setChosen} />
      {isNew && boards && <Field label="Its name" value={called} error={tried && !called.trim() ? NAMELESS : undefined} onValueChange={(next: string) => setCalled(next)} />}
    </FormDialog>
  );
}

export const ToBoardButton = ({ kind, onPress }: { kind?: "primary"; onPress: () => void }) => <Button kind={kind} onClick={onPress} aria-label="Add to a dashboard">{useNarrow() ? "Add" : "Add to a dashboard"}</Button>;

/** Gives the question a name that every chart and alert can ask by. */
export function AsMetric({ name, ask, onClose }: Keeping & { ask: AskJson }) {
  const [label, setLabel] = useState(name);
  const [description, setDescription] = useState("");
  const [tried, setTried] = useState(false);
  const make = useAct(makeMetricFn);
  const save = () => { if (!label.trim()) return setTried(true); make.mutate({ label, ask, ...(description.trim() && { description }) }, { onSuccess: () => { toast(`${label.trim()} is a metric now`); onClose(); } }); };
  return (
    <FormDialog title="New metric" kind="chart" save="Create metric" doing={doingOf(make)} onSave={save} onClose={onClose}>
      <Field label="Name" value={label} maxLength={100} error={tried && !label.trim() ? NAMELESS : undefined} onValueChange={(next: string) => setLabel(next)} />
      <Field label="Description" value={description} maxLength={300} onValueChange={(next: string) => setDescription(next)} />
    </FormDialog>
  );
}

/** Keeps the address in the list of Explore. */
export function InExplore({ name: first, at, onClose }: Keeping & { at: string }) {
  const [name, setName] = useState(first);
  const [tried, setTried] = useState(false);
  const keep = useAct(saveQuestionFn);
  const save = () => { if (!name.trim()) return setTried(true); keep.mutate({ in: "saved", name, at }, { onSuccess: () => { toast("Saved"); onClose(); } }); };
  return <FormDialog title="Save" kind="chart" doing={doingOf(keep)} onSave={save} onClose={onClose}><Field label="Name" value={name} error={tried && !name.trim() ? NAMELESS : undefined} onValueChange={(next: string) => setName(next)} /></FormDialog>;
}

export type Keeps = "board" | "metric" | "explore";
/** What is kept less often than on a dashboard. On a phone it is in the one menu of the page. */
export function KeepMenu({ onKeep }: { onKeep: (as: Keeps) => void }) {
  const items = <><MenuItem onSelect={() => onKeep("metric")}>Make it a metric</MenuItem><MenuItem onSelect={() => onKeep("explore")}>Save in Explore</MenuItem></>;
  return useNarrow() ? <BarTools><BarMenu>{items}</BarMenu></BarTools> : <Menu align="end" trigger={<IconButton icon="more" label="More" />}>{items}</Menu>;
}
