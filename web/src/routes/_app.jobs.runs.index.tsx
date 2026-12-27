import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { commandRunsFn } from "@web/fns/commands.ts";
import { runTotalsFn } from "@web/fns/jobs.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { CommandFigures, CommandList, CommandRail, stateOfCommands } from "../jobs/commands.tsx";
import css from "../jobs/list.module.css";
import { Runs } from "../jobs/list.tsx";
import { runSearch } from "../jobs/search.ts";
import { Answer, Select, Split } from "../kit/index.ts";

const search = runSearch.extend({ kind: z.string().optional().catch(undefined), /** What ran by hand or on a deploy, in no queue. */ only: z.literal("commands").optional().catch(undefined) });
export const Route = createFileRoute("/_app/jobs/runs/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: RunsPage });

/** No queue has this name: it would be one word. */
const COMMANDS = "only commands";
type Commands = Awaited<ReturnType<typeof commandRunsFn>>;

function RunsPage() {
  const { at, step, set } = useAddress(Route);
  const runs = useScoped(runTotalsFn, { ...(at.kind && { kind: at.kind }) });
  const commands = useScoped(commandRunsFn, {});
  const choose = (next: string) => step({ kind: next && next !== COMMANDS ? next : undefined, only: next === COMMANDS ? "commands" : undefined, s: at.only || next === COMMANDS ? undefined : at.s, by: undefined, at: undefined, cause: undefined });
  // An app that says nothing of its commands has no such list to choose.
  const others = at.only || commands.data?.rows.length ? [{ value: COMMANDS, label: "Commands" }] : [];
  const names = runs.data?.names ?? (at.kind ? [at.kind] : []);
  const which = <span className={css.whole}><Select label="Queue" hideLabel value={at.only ? COMMANDS : (at.kind ?? "")} onChange={choose} options={[{ value: "", label: "Every queue" }, ...others, ...names.map((name) => ({ value: name, label: name }))]} /></span>;
  const page = { at, step, set, which };
  if (!at.only) return <Answer of={runs} waiting={<Runs {...page} kind={at.kind} />}>{(totals) => <Runs {...page} kind={at.kind} totals={totals} />}</Answer>;
  const all = (data?: Commands) => <CommandsPage {...page} asked={commands} data={data} />;
  return <Answer of={commands} waiting={all()}>{all}</Answer>;
}

function CommandsPage({ at, step, set, which, asked, data }: Pick<Parameters<typeof Runs>[0], "at" | "step" | "set" | "which"> & { asked: Parameters<typeof CommandList>[0]["asked"]; data?: Commands }) {
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<string | null>();
  const chosen = at.at ?? first ?? undefined;
  const command = data?.rows.find(({ id }) => id === chosen);
  return (
    <>
      <CommandFigures data={data} value={stateOfCommands(at, data)} onChange={(s) => step({ s, by: undefined, at: undefined })} />
      <Split label="This command" open={open && command !== undefined} onClose={() => setOpen(false)} rail={data && first === null ? null : <CommandRail key={command?.id} command={command} />}>
        <CommandList asked={asked} data={data} which={which} search={at} step={step} selected={chosen} onFirst={setFirst} onSelect={(id) => { set({ at: id }); setOpen(true); }} />
      </Split>
    </>
  );
}
