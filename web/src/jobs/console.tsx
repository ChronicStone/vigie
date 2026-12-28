import { queueBoardFn, queueFileFn } from "@web/fns/jobs.ts";
import { useState } from "react";
import { useScoped } from "@web/lib/api.ts";
import { useGo } from "@web/lib/go.tsx";
import { Answer, Split } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { Nothing } from "../shell/nothing.tsx";
import { QueueRead } from "./queue.tsx";
import { queueTo } from "./links.ts";
import { firstOf, QueueList } from "./queues.tsx";
import type { QueueSearch } from "./search.ts";

/** Every queue on the left, and one of them read on the right: the one that is asked for, or else whichever needs a person. Where there is room for one of the two, it is the list, then the queue. */
export function QueuesConsole({ kind, at, step, set }: { kind?: string; at: QueueSearch; step: (patch: QueueSearch) => void; set: (patch: QueueSearch) => void }) {
  const [go, slim] = [useGo(), useSlim()];
  const board = useScoped(queueBoardFn, {});
  const [first, setFirst] = useState<string>();
  // It stays the same while one reads, whatever comes to need a person meanwhile.
  if (!first && board.data?.queues.length) setFirst(firstOf(board.data.queues));
  const read = kind ?? (slim ? undefined : first);
  const file = useScoped(queueFileFn, { kind: read ?? "" }, { enabled: read !== undefined });
  const isEmpty = board.data?.queues.length === 0;
  // Where nothing ran the whole page rests, its list too.
  const list = <QueueList asked={board} board={isEmpty ? undefined : board.data} selected={read} find={at.find ?? ""} onFind={(find) => set({ find: find || undefined })} onOpen={(id) => go(queueTo(id), { find: at.find })} />;
  const one = <Answer of={file} waiting={<QueueRead kind={read} isChosen={kind !== undefined} state={at.s} onState={(s) => step({ s })} />}>{(its) => <QueueRead kind={read} isChosen={kind !== undefined} file={its} state={at.s} onState={(s) => step({ s })} />}</Answer>;
  const page = <Split label="Queues" lead={list} open={kind !== undefined}>{one}</Split>;
  return isEmpty && !kind ? <Nothing one="run" part="run" kind="queue" waiting={page} /> : page;
}
