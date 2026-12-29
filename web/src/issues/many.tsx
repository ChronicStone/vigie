import { useState } from "react";
import type { IssueRow } from "@server/api/issues.ts";
import { judgeIssueFn, mergeIssuesFn } from "@web/fns/issues.ts";
import { errorText, useAct } from "@web/lib/api.ts";
import { times } from "@web/lib/say.ts";
import { Button, FormDialog, Select } from "../kit/index.ts";
import { Expected, Give } from "./act.tsx";
import { refused, sayGone } from "../shell/refused.ts";

/** What can be done to every issue that was picked, in the place of the search. How many they are is said in the place of the tabs. */
export function Many({ of, onClear }: { of: readonly IssueRow[]; onClear: () => void }) {
  const [asks, setAsks] = useState<"give" | "expected" | "merge" | null>(null);
  const judge = useAct(judgeIssueFn);
  const fps = of.map(({ fp }) => fp);
  const said = { fps, onClose: () => setAsks(null), onDone: onClear };
  return (
    <>
      <Button kind="quiet" onClick={onClear}>Clear</Button>
      <Button onClick={() => setAsks("give")}>Give to</Button>
      {of.length > 1 && <Button onClick={() => setAsks("merge")}>Merge</Button>}
      <Button onClick={() => setAsks("expected")}>Expected</Button>
      <Button kind="primary" working={judge.isPending} onClick={() => judge.mutate({ fps, verdict: "fixed" }, { onSuccess: (told) => { onClear(); sayGone(told); }, onError: refused })}>Mark as fixed</Button>
      {asks === "give" && <Give {...said} has={of.every(({ assignee }) => assignee === of[0]!.assignee) ? of[0]!.assignee : null} />}
      {asks === "expected" && <Expected {...said} />}
      {asks === "merge" && <Merge of={of} onClose={said.onClose} onDone={onClear} />}
    </>
  );
}

/** One of them keeps its name: the one with the most errors, unless somebody says another. */
function Merge({ of, onClose, onDone }: { of: readonly IssueRow[]; onClose: () => void; onDone: () => void }) {
  const [into, setInto] = useState(of.reduce((most, one) => (one.n > most.n ? one : most)).fp);
  const merge = useAct(mergeIssuesFn);
  return (
    <FormDialog kind="issue" title={`Merge ${of.length} issues`} save="Merge" doing={{ working: merge.isPending, wrong: merge.error ? errorText(merge.error) : undefined }} onSave={() => merge.mutate({ into, fps: of.map(({ fp }) => fp).filter((fp) => fp !== into) }, { onSuccess: onDone })} onClose={onClose}>
      <Select label="Into" options={of.map(({ fp, title, n }) => ({ value: fp, label: `${title}, ${times(n, "error")}` }))} value={into} onChange={setInto} />
    </FormDialog>
  );
}
