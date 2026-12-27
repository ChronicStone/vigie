import { useMemo } from "react";
import type { Version } from "@server/api/drafts.ts";
import type { Doc } from "../../../server/boards/steps.ts";
import { versionFn, versionsFn } from "@web/fns/boards.ts";
import { useFn } from "@web/lib/api.ts";
import { at as when } from "@web/lib/say.ts";
import { Answer, Avatar, Block, Line, Lines, PixelIcon, Split, Tag, usePlan } from "../kit/index.ts";
import { FIRST, planOf, Reading, ToCome } from "./sheet.tsx";

const saidOf = ({ added, changed, removed, renamed, moved }: Version): string[] => [
  ...(added ? [`${added} added`] : []), ...(changed ? [`${changed} changed`] : []), ...(removed ? [`${removed} removed`] : []), ...(renamed ? ["Renamed"] : []), ...(moved ? ["Moved"] : []),
];

/** Each save of the dashboard, and the board as it was then. What a version brought is tagged on its chart. */
export function Versions({ id, version, onVersion }: { id: string; version: number; onVersion: (version: number) => void }) {
  const all = useFn(versionsFn, { id }, { refetchInterval: false });
  const one = useFn(versionFn, { id, version }, { refetchInterval: false, staleTime: Infinity });
  const board = useMemo(() => (one.data ? (JSON.parse(one.data.doc) as Doc) : undefined), [one.data]);
  const tags = useMemo(() => new Map(one.data?.changes.map((change) => [change.id, change.is])), [one.data]);
  const plan = usePlan(`board ${id}`, board && planOf(board), FIRST);
  return (
    <Split label="Versions" rail={
      <Block kind="clock" title="Versions">
        <Answer of={all} waiting={<Lines label="Versions" waiting />}>
          {(versions) => (
            <Lines label="Versions">
              {versions.map((each, nth) => {
                const said = saidOf(each);
                return <Line key={each.version} nth={nth} isOn={each.version === version} onPress={() => onVersion(each.version)}
                  name={<>{each.agents.length > 0 ? <PixelIcon kind="agent" size={18} /> : <Avatar name={each.by || "Vigie"} />}&nbsp;{each.by || `Version ${each.version}`}</>}
                  note={[...each.agents, ...said.slice(1)].join(", ") || undefined} state={said[0] && <Tag tone="quiet">{said[0]}</Tag>} figure={when(each.at, "short")} />;
              })}
            </Lines>
          )}
        </Answer>
      </Block>
    }>
      <Answer of={one} waiting={<ToCome plan={plan} />}>{() => <Reading board={board!} tags={tags} />}</Answer>
    </Split>
  );
}
