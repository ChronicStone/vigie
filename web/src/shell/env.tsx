import { useLocation } from "@tanstack/react-router";
import { environments, type Environment, useScope } from "@web/lib/scope.ts";
import { type EnvironmentLook, EnvironmentSwitch } from "../kit/index.ts";
import { useStep } from "./go.tsx";
import { SETTINGS, whereIs } from "./places.ts";

/** Full where a mistake is felt, half full for the first of the others, empty for the rest. */
export function lookOf(env: string, all: readonly Environment[]): EnvironmentLook {
  if (all.find(({ key }) => key === env)?.protected) return "full";
  return all.find((one) => !one.protected)?.key === env ? "half" : "empty";
}

/** With only one environment there is nothing to choose, and Settings are of every one. */
export function EnvironmentHere() {
  const { env } = useScope();
  const step = useStep();
  const path = useLocation({ select: (location) => location.pathname });
  const at = whereIs(path);
  const all = environments();
  if (all.length < 2 || at?.place === SETTINGS) return null;
  return <EnvironmentSwitch options={all.map(({ key, label }) => ({ value: key, label, look: lookOf(key, all) }))} value={env} one={at?.one} onChange={(next) => step({ env: next })} />;
}
