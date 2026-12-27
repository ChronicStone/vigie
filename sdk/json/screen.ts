import { type PanelJson } from "./definition.ts";
import { type FieldJson, type RefJson, type SelectionJson } from "./signal.ts";

/** A sentence, cut at the values that are filled in later. */
export type TextJson = readonly (string | RefJson)[];
/** A field says what the value means, and its `attribute` where it is. */
export type FactJson = RefJson | TextJson | Exclude<FieldJson, { kind: "secret" }>;
export type FactsJson = Readonly<Record<string, FactJson>>;
/** What is given to an action or a component: a value, or where to find it. */
export type GivenJson = RefJson | { value: unknown } | { ask: PanelJson["ask"] };

export type BlockJson =
  | PanelJson
  | { events: SelectionJson }
  | { flow: string }
  | { row: readonly BlockJson[] }
  | { group: string; items: readonly BlockJson[] }
  | { facts: FactsJson; title?: string }
  | { link: string; to: TextJson }
  | { action: string; with?: Readonly<Record<string, GivenJson>> }
  /** The one with this id, or its list when there is none. */
  | { entity: string; id?: TextJson }
  | { dashboard: string }
  | { component: string; props: Readonly<Record<string, GivenJson>> }
  /** One that Vigie draws, by its name in `SCREENS`. */
  | { built: string }
  /** All that Vigie draws here and that is not named elsewhere. */
  | { rest: readonly string[] };
