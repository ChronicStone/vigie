import { useDeferredValue, useState } from "react";
import { saveRulesFn, tryRulesFn } from "../fns/settings.ts";
import { Answer, Block, Button, Counts, Field, Hole, Masked, type MaskedLine, Pad, Select, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useFn } from "../lib/api.ts";
import { count } from "../lib/say.ts";
import { useScope } from "../lib/scope.ts";
import { useDo } from "./again.tsx";
import type { Data, Rules } from "./data.ts";
import form from "./form.module.css";
import { Facts, FormDialog, ReadDialog } from "./form.tsx";
import css from "./privacy.module.css";

type Rule = { id: string; name: string; mono: boolean; from: "always" | "here" | "code"; acts: number; without?: Rules; detail?: string };
const FROM = { always: "Always", here: "Here", code: "In code" } as const;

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

/** What is never written, rule by rule, what hides the most first. */
export function Hidden({ hidden }: { hidden: Data["hidden"] | undefined }) {
  const [opened, setOpened] = useState<string | null>(null);
  const [adds, setAdds] = useState(false);
  const narrow = useNarrow();
  const save = useDo(saveRulesFn);
  const all = hidden && rulesOf(hidden).toSorted((a, b) => b.acts - a.acts);
  const most = Math.max(1, all?.[0]?.acts ?? 0);
  const total = all?.reduce((sum, { acts }) => sum + acts, 0);
  const rule = all?.find(({ id }) => id === opened);
  const close = () => { setOpened(null); save.reset(); };
  return (
    <Block kind="hidden" title="Hidden" meta={total ? `${count(total)}${narrow ? "" : " since the start"}` : undefined} actions={<Button onClick={() => setAdds(true)}>Hide something</Button>}>
      <Counts gauges label="Hidden" rows={all?.map(({ id, name, mono, from, acts }) => ({ id, name, code: mono, kind: FROM[from], n: count(acts), part: acts / most, open: () => setOpened(id) }))} />
      {hidden?.broken && <Pad><p className={form.refused} role="alert">{hidden.broken}</p></Pad>}
      {hidden && adds && <NewRule rules={hidden.rules} onClose={() => setAdds(false)} />}
      {rule && (
        <ReadDialog title={rule.name} onClose={close} wrong={save.wrong} actions={<>{rule.from === "here" && <Button working={save.working} onClick={() => save.run(rule.without!, close)}>Remove</Button>}<Button kind="primary" onClick={close}>Done</Button></>}>
          <Facts rows={[["Written", rule.from === "always" ? "In Vigie" : rule.from === "here" ? "Here" : "In the app's code"], rule.detail !== undefined && ["Hides", rule.detail], ["Since the start", `${count(rule.acts)} hidden`]]} />
        </ReadDialog>
      )}
      {save.again}
    </Block>
  );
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
                  <p>{read ? <><b>{count(changed)}</b> of the {count(read)} newest events</> : "Nothing arrived yet to try it on"}</p>
                  <Masked bare label="Would be kept as" lines={events.flatMap(({ id, changes }) => changes.map((change) => ({ ...change, id: `${id}${change.field}` }))).slice(0, 4)} />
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

/** A few lines, as they are kept with these rules. */
export function Examples({ data }: { data: Data | undefined }) {
  const lines = data && (data.hidden.broken ? [] : data.examples.map((line): MaskedLine => ({ id: line.before, ...line })));
  const { isHere } = usePlan("examples", lines && { isHere: lines.length > 0 }, { isHere: true });
  return isHere && <Block kind="logs" title="Written like this"><Masked label="Written like this" lines={lines} /></Block>;
}
