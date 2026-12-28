import { AGAINST, type Against } from "./against.ts";
import { Popover } from "@base-ui/react/popover";
import { Fragment, type ReactNode } from "react";
import { Button } from "./button.tsx";
import { asField } from "./ident.tsx";
import { useLayer } from "./kit.tsx";
import { Menu, MenuItem } from "./menu.tsx";
import { Cell, Pick, type Choices } from "./pick.tsx";
import css from "./question.module.css";
import { Select } from "./select.tsx";

const NONE = "";
const ALL = "all";
const idOf = (part: string, value: string) => JSON.stringify([part, value]);

export type QuestionProps = {
  /** line: over what it draws, as in Explore. rows: in a rail, one under the other. */
  layout: "line" | "rows";
  /** As `Asks`. */
  tall?: boolean;
  /** What is drawn, and all that could be. */
  show: { id: string; label: string; groups: Choices[]; onChange: (id: string) => void; onTyped?: (text: string) => void };
  /** How it is measured, when it is chosen apart: "Count", "Slowest 5%". */
  how?: { value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void };
  /** One value of each part it is narrowed to. `found`: what those parts have now. */
  only: null | { chosen: Readonly<Record<string, string>>; found: readonly { id: string; label: string; values: readonly { value: string; count: number }[] }[]; isLooking: boolean; onSearch: (text: string) => void; onChange: (next: Record<string, string>) => void };
  /** null: it is not cut, or not here. The same for `only`. */
  by: null | { id: string | undefined; parts: readonly { id: string; label: string }[]; onChange: (id: string | undefined) => void };
  /** null: what is drawn has no other day beside it. */
  against: { value: Against | undefined; onChange: (next: Against | undefined) => void } | null;
  /** At its right end: how the answer is drawn. */
  end?: ReactNode;
  /** What this place asks after it, in the same line: `<QuestionPart label="Limit" value="Over 5%">`, or a Menu whose trigger is a `<Cell>`. */
  children?: ReactNode;
};

/** One question, asked one way wherever it is asked: Show, Only, Split by, Against. What comes after is of the place: how it is drawn, a limit. */
export function Question({ layout, tall, show, how, only, by, against, end, children }: QuestionProps) {
  const isLine = layout === "line";
  const chosen = Object.entries(only?.chosen ?? {});
  const [first] = chosen;
  const split = by?.parts.find(({ id }) => id === by.id);
  const values: Choices[] = [
    { label: "", items: [{ id: ALL, label: "All" }] },
    ...(only?.found ?? []).filter((part) => part.values.length > 0).map((part) => ({ label: part.label, items: part.values.map(({ value, count }) => ({ id: idOf(part.id, value), label: value, aside: count.toLocaleString("en-US"), mono: true, as: asField(part.id) })) })),
  ];
  const choose = (id: string) => {
    if (!only) return;
    if (id === ALL) return only.onChange({});
    const [part, value] = JSON.parse(id) as [string, string];
    const { [part]: was, ...rest } = only.chosen;
    only.onChange(was === value ? rest : { ...rest, [part]: value });
  };
  const field = (label: ReactNode, quiet = false) => (isLine ? undefined : <Button caret><span className={css.said} data-quiet={quiet || undefined}>{label}</span></Button>);
  const parts = [
    ["Show", <>
      <Pick label="Show" hint="Find" empty="None" value={show.label} groups={show.groups} chosen={new Set([show.id])} onChoose={show.onChange} onTyped={show.onTyped} trigger={field(show.label)} />
      {how && <Select label="Measured by" hideLabel options={how.options} value={how.value} onChange={how.onChange} />}
    </>],
    ["Only", only && <Pick key="only" label="Only" hint="Find" empty={only.isLooking ? "" : "None"} mono={isLine && chosen.length > 0} as={chosen.length === 1 ? asField(first![0]) : undefined} value={chosen.map(([, value]) => value).join(", ") || "All"} groups={values} chosen={new Set(chosen.length ? chosen.map(([part, value]) => idOf(part, value)) : [ALL])} onChoose={choose} onSearch={only.onSearch} trigger={field(first ? chosen.map(([, value]) => value).join(", ") : "All", !first)} />],
    ["Split by", by && <Pick key="by" label="Split by" hint="Find" empty="None" value={split?.label ?? "None"} groups={[{ label: "", items: [{ id: NONE, label: "None" }, ...by.parts.map(({ id, label }) => ({ id, label }))] }]} chosen={new Set([by.id ?? NONE])} onChoose={(id) => by.onChange(id || undefined)} trigger={field(split?.label ?? "None", !split)} />],
    ["Against", against && (
      <Menu trigger={field(against.value ? AGAINST[against.value] : "None", !against.value) ?? <Cell label="Against" value={against.value ? AGAINST[against.value] : "None"} />}>
        {([undefined, "day", "week"] as const).map((each) => <MenuItem key={each ?? NONE} icon={against.value === each ? "check" : undefined} onSelect={() => against.onChange(each)}>{each ? AGAINST[each] : "None"}</MenuItem>)}
      </Menu>
    )],
  ] as const;
  if (isLine) return <Asks tall={tall} end={end}>{parts.map(([label, control]) => <Fragment key={label}>{control}</Fragment>)}{children}</Asks>;
  return <>{parts.map(([label, control]) => control && <Row key={label} label={label}>{control}</Row>)}{children}</>;
}

/** The line of cells by itself, for what is asked without these four: an address, or a question that has not come yet, whose cells hold a `<Hole>`. */
export const Asks = ({ tall, end, children }: { /** As its question. */ end?: ReactNode; /** Each part on two lines, its name over what is chosen: where the question is the page, and has seven of them. */ tall?: boolean; children: ReactNode }) => <div className={css.ask} data-tall={tall || undefined}>{children}{end && <div className={css.end}>{end}</div>}</div>;

/** One more cell of the question, whose answer is not a list: it opens on what sets it, as Rows. "Limit: Over 5%", "For: 5 min". */
export function QuestionPart({ label, value, layout = "line", isQuiet = false, isMoved, children }: { /** It is not what is kept. */ isMoved?: boolean; label: string; value: ReactNode; /** As its question. */ layout?: QuestionProps["layout"]; /** It is not set. */ isQuiet?: boolean; children: ReactNode }) {
  const layer = useLayer();
  const part = (
    <Popover.Root>
      <Popover.Trigger render={layout === "line" ? <Cell label={label} value={value} data-moved={isMoved || undefined} /> : <Button caret aria-label={label}><span className={css.said} data-quiet={isQuiet || undefined}>{value}</span></Button>} />
      <Popover.Portal container={layer}>
        <Popover.Positioner className={css.place} align="start" sideOffset={6} collisionPadding={8}>
          <Popover.Popup className={css.sets} data-keys-stay-here="" aria-label={label}>{children}</Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
  return layout === "line" ? part : <Row label={label}>{part}</Row>;
}

/** One setting in a rail: its name, and what it is set to. Without a name, it is the one thing its place is named after. */
export function Row({ label, isWrong, children }: { label?: string; isWrong?: boolean; children: ReactNode }) {
  return <div className={css.setting} data-wrong={isWrong || undefined} data-whole={!label || undefined}>{label && <span>{label}</span>}<div>{children}</div></div>;
}
