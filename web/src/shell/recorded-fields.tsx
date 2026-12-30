import type { ReactNode } from "react";
import { thingAt, useLayouts } from "@web/lib/definitions.ts";
import type { Subject } from "@web/lib/subject.ts";
import { Block, Pairs, Recorded } from "../kit/index.ts";

const PAGES: Record<string, (value: string) => Subject> = {
  service: (name) => ({ is: "service", name }),
  version: (name) => ({ is: "release", name }),
};
/** `short`: its name where the family it is in was said already. `after`: beside its value. */
type RecordedField = readonly [name: string, value: string, more?: { short?: string; after?: ReactNode }];

/** The page of what a field names, when it has one. */
export function usePageOf() {
  const { entities } = useLayouts().layouts;
  return (name: string, value: string, beside?: Readonly<Record<string, string>>): Subject | undefined => { const thing = thingAt(entities, name, value, beside); return thing ? { is: "entity", of: thing.entity, id: thing.id } : PAGES[name]?.(value); };
}

/** Pressed, a field keeps only what has it; the value of one that has a page opens it. */
export function RecordedPairs({ of, onField }: { of: readonly RecordedField[]; onField: (field: string, value: string) => void }) {
  const pageOf = usePageOf();
  const beside = Object.fromEntries(of.map(([name, value]) => [name, value]));
  const calledOf = ([name, , more]: RecordedField) => more?.short ?? name;
  const rows = of.map((one): readonly [string, ReactNode, Subject?] => {
    const [name, value, more] = one;
    const read = <Value key={name} name={name} wraps>{value}</Value>;
    return [calledOf(one), more?.after ? <>{read} {more.after}</> : read, pageOf(name, value, beside)];
  });
  return <Pairs rows={rows} onPress={(called) => { const pressed = of.find((one) => calledOf(one) === called); if (pressed) onField(pressed[0], pressed[1]); }} />;
}
/** `db.repeatedStatement` says at its end what it holds. */
const Value = ({ name, wraps, children }: { name: string; wraps?: boolean; children: string }) => <Recorded wraps={wraps} name={/(statement|sql|query)$/i.test(name) ? "sql" : name}>{children}</Recorded>;
const nothing = () => {};
export const PairsToCome = ({ names }: { names: readonly string[] }) => <Pairs waiting={names} onPress={nothing} />;

/** All that was recorded with an event or a step. */
export const RecordedFields = ({ of, onField }: { of: readonly RecordedField[]; onField: (field: string, value: string) => void }) => of.length > 0 && <Block kind="steps" title="Fields"><RecordedPairs of={of} onField={onField} /></Block>;
export const FieldsToCome = ({ names }: { names: readonly string[] }) => names.length > 0 && <Block kind="steps" title="Fields"><PairsToCome names={names} /></Block>;
