import { startedAgentsFn } from "../fns/triggers.ts";
import { Opens, PixelIcon } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useShellData } from "../shell/data.ts";
import { Go } from "../lib/go.tsx";
import { UNREADABLE } from "./company.ts";
import { counted } from "./words.ts";

/** The agents that Vigie starts by itself, for whoever runs the project. Nothing of it for anyone else. */
export function useStarted() {
  const isMine = useShellData().data?.me.may.includes("project:manage");
  const { data, isPending } = useFn(startedAgentsFn, undefined as never, { enabled: isMine === true });
  return { isMine, started: isMine === false ? [] : data, isComing: isMine !== false && isPending };
}

export type Started = Awaited<ReturnType<typeof startedAgentsFn>>[number];
export const startedRow = ({ id, name, trouble, heard, days }: Started) => {
  const isBad = trouble === UNREADABLE || Boolean(trouble && heard);
  return (
  <Opens key={id} mark={<PixelIcon kind="agent" size={18} plain={!isBad} bad={isBad} />} name={name} side="Agent" state={trouble ?? counted(days.reduce((all, n) => all + n, 0), "session")} tone={isBad ? "bad" : "quiet"} render={<Go to="/alerts/triggers/connect" search={{ id }} />} />
);
};
