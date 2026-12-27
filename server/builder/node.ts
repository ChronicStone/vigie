import { type AnyEntity } from "./entity.ts";
import { type BuiltIn, type Duration, type FieldsJson, type FilterJson, type FlowJson, type MeasureJson, type ProbeJson, type RefJson, type StepJson } from "../../sdk/json/index.ts";

/**
 * What SDK values are made of. They point at each other instead of naming each other, so a rename in the editor is enough
 * and a plugin can be given a prefix. `collect` turns them into JSON, where names take over.
 */
export const node: unique symbol = Symbol.for("vigie.node");

export type SourceNode =
  | { is: "built-in"; id: BuiltIn }
  | { is: "signal"; id: string; of: SelectionNode; fields: FieldsJson; title?: string; probe?: ProbeJson }
  | { is: "flow"; id: string; by: string; start: SelectionNode; steps: (Omit<StepJson, "on"> & { on: SelectionNode })[]; title?: string; /** A flow of jobs: what it follows, and the job that begins it. */ jobs?: Omit<NonNullable<FlowJson["jobs"]>, "entity"> & { entity: AnyEntity } };

export type SqlNode = { texts: readonly string[]; holes: readonly ({ field: string } | { value: string | number | boolean | RefJson } | SelectionNode)[] };
export type SelectionNode = { source: SourceNode; where: readonly (FilterJson | SqlNode)[] };
export type QuestionNode =
  | (SelectionNode & { measure: MeasureJson; by?: readonly string[]; over?: "auto" | Duration; last?: Duration; per?: "request" | "task"; top?: number })
  | (SelectionNode & { rows: readonly string[]; limit?: number; last?: Duration })
  | SqlNode;

export const isSql = (value: object): value is SqlNode => "texts" in value && "holes" in value;
