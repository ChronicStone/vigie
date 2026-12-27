import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { tableSqlFn } from "@web/fns/tables.ts";
import { errorText } from "@web/lib/api.ts";
import { exported } from "@web/lib/csv.ts";
import { length, times } from "@web/lib/say.ts";
import { Block, Button, Editor, Empty } from "../kit/index.ts";
import { AnswerRows } from "../shell/answer-rows.tsx";

/** Read-only SQL on the application's database. */
export function TableSql({ table }: { table: string }) {
  const [sql, setSql] = useState(`select *\nfrom "${table}"\nlimit 100`);
  const field = useRef<HTMLTextAreaElement>(null);
  const run = useMutation({ mutationFn: (text: string) => tableSqlFn({ data: { sql: text } }) });
  const result = run.data && { ...run.data, rowsRead: 0, rows: run.data.rows.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, (value as unknown) instanceof Date ? (value as unknown as Date).toISOString().replace("T", " ").replace(/(\.0+)?Z$/, "") : value]))), columns: run.data.columns.map((name) => ({ name, type: run.data!.rows.every((row) => row[name] === null || typeof row[name] === "number") ? "Float" : "String" })) };
  const ask = () => run.mutate(sql);
  return (
    <>
      <Editor field={field} value={sql} onChange={setSql} onRun={ask} />
      <Block kind="database" title="Result" meta={result && !run.error ? `${times(result.rows.length, "row")}, ${length(result.elapsed)}` : undefined} actions={
        <>
          {result && result.rows.length > 0 && <Button kind="quiet" onClick={() => exported(result, table)}>Export CSV</Button>}
          <Button kind="primary" working={run.isPending} shortcut="mod+Enter" onClick={ask}>Run</Button>
        </>
      }>
        {run.error ? <Empty>{errorText(run.error)}</Empty> : !result ? <Empty>Read only, 30 s at most</Empty> : result.rows.length ? <AnswerRows of={result} /> : <Empty>No row</Empty>}
      </Block>
    </>
  );
}
