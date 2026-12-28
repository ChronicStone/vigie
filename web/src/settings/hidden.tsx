import { useDeferredValue, useState } from "react";
import { saveRulesFn, tryRulesFn } from "../fns/settings.ts";
import { Answer, Block, Button, Field, Hole, Rows, Select, usePlan, type Column } from "../kit/index.ts";
import { useFn } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { useDo } from "./again.tsx";
import type { Data, Rules } from "./data.ts";
import form from "./form.module.css";
import { Facts, FormDialog, ReadDialog } from "./form.tsx";
import css from "./privacy.module.css";

type Rule = { id: string; name: string; mono: boolean; from: "always" | "here" | "code"; acts: number; without?: Rules; detail?: string };
const FROM = { always: "Always", here: undefined, code: "In code" } as const;

const bare = (path: string) => path.replace(/^\/+|\/+\*?$/g, "");
/** Those Vigie always follows, those written here, and those of the app's code. */
function rulesOf({ always, rules, code, files, counts }: Data["hidden"]): Rule[] {
  const acts = (id: string) => counts[id] ?? 0;
  const written = (of: Rules, from: "here" | "code"): Rule[] => [
    ...(of.attributes ?? []).map((name): Rule => ({ id: `${from}attribute:${name}`, name, mono: true, from, acts: acts(`attribute:${name}`), without: { ...of, attributes: of.attributes!.filter((one) => one !== name) } })),
    ...(of.paths ?? []).map((path): Rule => ({ id: `${from}path:${path}`, name: `${path.replace(/\/+\*?$/, "")}/*`, mono: true, from, acts: acts(`path:/${bare(path)}`), without: { ...of, paths: of.paths!.filter((one) => one !== path) } })),
    ...(of.patterns ?? []).map(({ source }): Rule => ({ id: `${from}pattern:${source}`, name: source, mono: true, from, acts: acts(`pattern:${source}`), without: { ...of, patterns: of.patterns!.filter((one) => one.source !== source) } })),
  ];
  return [
    ...written(rules, "here"),
    ...written(code, "code"),
    // The files of the server often say again what the app sends with its events: one line for one rule.
    ...files.names.filter(({ name }) => !code.attributes?.includes(name)).map(({ name }): Rule => ({ id: `file${name}`, name, mono: true, from: "code", acts: acts(`attribute:${name}`) })),
    ...files.paths.filter((path) => !code.paths?.some((one) => bare(one) === bare(path))).map((path): Rule => ({ id: `file${path}`, name: `${bare(path)}/*`, mono: true, from: "code", acts: acts(`path:/${bare(path)}`) })),
    ...always.map(({ id, title, detail, count }): Rule => ({ id, name: title, mono: false, from: "always", acts: count, detail })),
  ];
}

const RULES: Column<Rule>[] = [
  { head: "What", width: "minmax(0, 1fr)", cell: ({ name, mono }) => (mono ? <span className={css.code}>{name}</span> : <b className={form.strong}>{name}</b>) },
  { head: "Written", width: "minmax(0, 0.74fr)", slim: "80px", cell: ({ from }) => FROM[from] },
  { head: "Hidden", width: "88px", slim: "64px", align: "end", cell: ({ acts }) => <span className={form.lit}>{count(acts)}</span> },
];
/** What is never written, rule by rule, and how often each one acted. */
export function Hidden({ hidden }: { hidden: Data["hidden"] | undefined }) {
  const [opened, setOpened] = useState<string | null>(null);
  const [adds, setAdds] = useState(false);
  const save = useDo(saveRulesFn);
  const all = hidden && rulesOf(hidden);
  const rule = all?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); save.reset(); };
  return (
    <>
      <Block kind="lock" title="Hidden" actions={<Button onClick={() => setAdds(true)}>Hide something</Button>}>
        <Rows bare size="check" first={8} label="What is hidden" columns={RULES} rows={all} rowId={({ id }) => id} open={({ id }) => () => setOpened(id)} />
        {hidden?.broken && <p className={form.refused} role="alert">{hidden.broken}</p>}
      </Block>
      {hidden && adds && <NewRule rules={hidden.rules} onClose={() => setAdds(false)} />}
      {rule && (
        <ReadDialog title={rule.name} onClose={close} wrong={save.wrong} actions={<>{rule.from === "here" && <Button working={save.working} onClick={() => save.run(rule.without!, close)}>Remove</Button>}<Button kind="primary" onClick={close}>Done</Button></>}>
          <Facts rows={[["Written", rule.from === "always" ? "In Vigie" : rule.from === "here" ? "Here" : "In the app's code"], rule.detail !== undefined && ["Hides", rule.detail], ["Since the start", `${count(rule.acts)} hidden`]]} />
        </ReadDialog>
      )}
      {save.again}
    </>
  );
}

type Example = Data["examples"][number];
const EXAMPLES: Column<Example>[] = [
  { head: "What the app sends", width: "calc(50% + 6px)", slim: "minmax(0, 1fr)", cell: ({ before }) => <span className={`${css.code} ${css.sent}`}>{before}</span> },
  { head: "What is kept", width: "minmax(0, 1fr)", slim: "under", cell: (line) => <Kept {...line} /> },
];
/** What a line looks like after the rules, beside what came. */
export function Written({ data }: { data: Data | undefined }) {
  const examples = data?.hidden.broken ? [] : data?.examples;
  const { n } = usePlan("written like this", examples && { n: examples.length }, { n: 4 });
  return n > 0 && <Block kind="hidden" title="Written like this"><Rows size="check" waiting={n} label="Written like this" columns={EXAMPLES} rows={examples} rowId={({ before }) => before} /></Block>;
}

const KINDS = {
  attributes: { label: "A field", field: "Name of the field", like: "customer.iban" },
  paths: { label: "The end of a path", field: "Hide what follows", like: "/invitations" },
  patterns: { label: "A pattern", field: "Regular expression", like: "\\bFR\\d{12}\\b" },
} as const;
type Kind = keyof typeof KINDS;
const CHOICES = (Object.keys(KINDS) as Kind[]).map((value) => ({ value, label: KINDS[value].label }));
const withOne = (rules: Rules, kind: Kind, text: string): Rules => (kind === "patterns" ? { ...rules, patterns: [...(rules.patterns ?? []), { source: text, flags: "" }] } : { ...rules, [kind]: [...(rules[kind] ?? []), text] });

/** Tried on the newest events while it is written. */
function NewRule({ rules, onClose }: { rules: Rules; onClose: () => void }) {
  const { env } = useScope();
  const [kind, setKind] = useState<Kind>("attributes");
  const [text, setText] = useState("");
  const [checked, setChecked] = useState(false);
  const save = useDo(saveRulesFn);
  const written = useDeferredValue(text.trim());
  const tried = useFn(tryRulesFn, { env, rules: written ? withOne({}, kind, written) : {} }, { refetchInterval: false, enabled: written !== "" });
  const send = () => { setChecked(true); if (text.trim()) save.run(withOne(rules, kind, text.trim()), onClose); };
  return (
    <>
      <FormDialog title="Hide something" save="Hide it from now on" working={save.working} wrong={save.wrong} onSave={send} onClose={onClose}>
        <Select label="Hide" options={CHOICES} value={kind} onChange={setKind} />
        <Field label={KINDS[kind].field} mono placeholder={KINDS[kind].like} autoFocus autoComplete="off" spellCheck={false} value={text} onValueChange={(next: string) => setText(next)} error={checked && !text.trim() ? "Fill this in" : tried.data?.problems[0]?.says} />
        {written && !tried.data?.problems.length && (
          <div className={css.tried}>
            <Answer of={tried} waiting={<TriedToCome />}>
              {({ changed, read, events }) => (
                <>
                  <p>{read ? <><b>{changed.toLocaleString("en-GB")}</b> of the {read.toLocaleString("en-GB")} newest events</> : "Nothing arrived yet to try it on"}</p>
                  {events.flatMap(({ id, changes }) => changes.map((change) => ({ id, ...change }))).slice(0, 4).map(({ id, field, before, after }) => <Line key={`${id}${field}`} name={field} before={before} after={after} />)}
                </>
              )}
            </Answer>
          </div>
        )}
      </FormDialog>
      {save.again}
    </>
  );
}

/** What a rule would do, while it is tried. */
export const TriedToCome = () => <p><Hole w="72%" /></p>;

/** What is kept, with what stands for what was hidden: the whole word of it, up to a space or a slash. */
function Kept({ before, after }: { before: string; after: string }) {
  let from = 0;
  while (from < after.length && after[from] === before[from]) from++;
  let end = 0;
  while (end < after.length - from && end < before.length - from && after.at(-1 - end) === before.at(-1 - end)) end++;
  const start = Math.max(after.lastIndexOf(" ", from), after.lastIndexOf("/", from)) + 1;
  const until = after.length - end + after.slice(after.length - end).search(/[\s/]|$/);
  return <code className={`${css.code} ${css.kept}`}>{after.slice(0, start)}<mark>{after.slice(start, until)}</mark>{after.slice(until)}</code>;
}
/** While a rule is tried: where it acts, what is kept, and what came. */
const Line = ({ name, before, after }: { name: string; before: string; after: string }) => <div className={css.line}><span>{name}</span><Kept before={before} after={after} /><s>{before}</s></div>;
