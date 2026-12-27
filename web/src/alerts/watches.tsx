import { envLabel, useScope } from "@web/lib/scope.ts";
import { Tag } from "../kit/index.ts";
import { useShellData } from "../shell/data.ts";

/** The environment alerts watch, whichever is on screen: what an alert may ask is what is sent there. */
export function useWatched() {
  const { env } = useScope();
  return useShellData().data?.watched ?? env;
}

/** From another environment, the figures of alerts are not those of the pages around them, and each page of alerts says whose they are. */
export function Watches() {
  const { env } = useScope();
  const watched = useWatched();
  return watched === env ? null : <Tag tone="quiet">{`Watches ${envLabel(watched)}`}</Tag>;
}
