import { startedAgentsFn } from "../fns/triggers.ts";
import { useFn } from "../lib/api.ts";
import { useShellData } from "../shell/data.ts";
import { UNREADABLE } from "./company.ts";

/** The agents that Vigie starts by itself, for whoever runs the project. Nothing of it for anyone else. */
export function useStarted() {
  const isMine = useShellData().data?.me.may.includes("project:manage");
  const { data, isPending } = useFn(startedAgentsFn, undefined as never, { enabled: isMine === true });
  return { isMine, started: isMine === false ? [] : data, isComing: isMine !== false && isPending };
}

export type Started = Awaited<ReturnType<typeof startedAgentsFn>>[number];
export const sum = (days: readonly number[]) => days.reduce((all, n) => all + n, 0);
/** It worked, and does no more. One that was never tried is not there yet. */
export const failsNow = ({ trouble, heard }: Pick<Started, "trouble" | "heard">) => trouble === UNREADABLE || Boolean(trouble && heard);
