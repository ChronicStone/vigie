import { startedAgentsFn } from "../fns/triggers.ts";
import { Opens, PixelIcon } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { useShellData } from "../shell/data.ts";
import { Go } from "../lib/go.tsx";
import { UNREADABLE } from "./company.ts";
import { counted } from "./words.ts";

/** The agents that Vigie starts by itself, for whoever runs the project. Nothing of it for anyone else. */
export function useStarted() {
  const isMine = useShellData().data?.me.may.includes("project:manage") ?? false;
  return { isMine, started: useFn(startedAgentsFn, undefined as never, { enabled: isMine }).data };
}

type Started = Awaited<ReturnType<typeof startedAgentsFn>>[number];
/** `under`: what it is, in a list that has others than agents. */
export const startedRow = (under?: string) => ({ id, name, trouble, heard, sessions }: Started) => {
  const isBad = trouble === UNREADABLE || Boolean(trouble && heard);
  return (
  <Opens key={id} mark={<PixelIcon kind="agent" plain={!isBad} bad={isBad} />} name={name} under={under} state={trouble ?? counted(sessions, "session")} tone={isBad ? "bad" : "quiet"} render={<Go to="/alerts/triggers/connect" search={{ id }} />} />
);
};
