import { lazy } from "react";
import { Button, IconButton, Menu, MenuItem } from "../kit/index.ts";
import { useNarrow, useWide } from "../kit/media.ts";
import { BarMenu, BarTools } from "../shell/bar.tsx";

/** Their forms come when one is opened, not with the page. */
const forms = () => import("./keep.tsx");
export const ToBoard = lazy(async () => ({ default: (await forms()).ToBoard }));
export const AsMetric = lazy(async () => ({ default: (await forms()).AsMetric }));
export const InExplore = lazy(async () => ({ default: (await forms()).InExplore }));

/** `from`: the window that has room for all its words, where more buttons stand beside it. */
export const ToBoardButton = ({ kind, from, onPress }: { kind?: "primary"; from?: number; onPress: () => void }) => <Button kind={kind} onClick={onPress} aria-label="Add to a dashboard">{useWide(from) ? "Add to a dashboard" : "Add"}</Button>;

export type Keeps = "board" | "metric" | "explore";
/** What is kept less often than on a dashboard. On a phone it is in the one menu of the page. */
export function KeepMenu({ onKeep }: { onKeep: (as: Keeps) => void }) {
  const items = <><MenuItem onSelect={() => onKeep("metric")}>Make it a metric</MenuItem><MenuItem onSelect={() => onKeep("explore")}>Save in Explore</MenuItem></>;
  return useNarrow() ? <BarTools><BarMenu>{items}</BarMenu></BarTools> : <Menu align="end" trigger={<IconButton icon="more" label="More" />}>{items}</Menu>;
}
