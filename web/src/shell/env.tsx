import { useLocation } from "@tanstack/react-router";
import { environments, useScope } from "@web/lib/scope.ts";
import { EnvironmentSwitch } from "../kit/index.ts";
import { useStep } from "./go.tsx";
import { SETTINGS, whereIs } from "./places.ts";

/** With only one environment there is nothing to choose, and Settings are of every one. */
export function EnvironmentHere() {
  const { env } = useScope();
  const step = useStep();
  const path = useLocation({ select: (location) => location.pathname });
  const all = environments();
  if (all.length < 2 || whereIs(path)?.place === SETTINGS) return null;
  return <EnvironmentSwitch options={all.map(({ key, label, protected: isMain = false }) => ({ value: key, label, isMain }))} value={env} onChange={(next) => step({ env: next })} />;
}
