import { type Block, type FactValue, type Page } from "./block.ts";
import { type BlockOf, type IdJson } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { type RowOf } from "./point.ts";
import { type Ref, refs, type Refs, type Said } from "../../sdk/ref.ts";

type KeyOf<Row> = Extract<keyof Row, string>;
export type EntityOptions<Row> = {
  title?: string;
  /**
   * The attributes that hold its id. For "order": `order.id`, `orderId` and `order_id`, unless you say. One that is part of a
   * longer value is written `{ in: "task.payload.reference", as: "FR-*" }`. The key of a run is always one of them: "order:*".
   */
  ids?: readonly IdJson[];
  /** What a person calls it: "Order 7781". */
  name?: (row: Refs<Row>) => Said;
  /** What to know at a glance. Names of fields, or your own words for them. */
  facts?: readonly KeyOf<Row>[] | ((row: Refs<Row>) => Readonly<Record<string, FactValue>>);
  /** Fields about a person. Whoever may not see who people are gets an alias. */
  personal?: readonly KeyOf<Row>[];
  /** Its page in your own admin. */
  link?: (row: Refs<Row>) => Said;
  /** Reads it. Runs in your app, never in Vigie, with a time limit. Without it, facts are the last values that were sent. */
  load?: (id: string, asker: Asker) => Promise<Row | null | undefined> | Row | null | undefined;
  show?: (page: Page<BlockOf["entity"]>, row: Refs<Row>) => readonly Block[];
};
/** How the key of a run names it: "order:o_7781". The adapters write it so, unless its ids say another way. */
export const keyOf = ({ id, options: { ids = [] } }: AnyEntity): { in: string; as: string } => {
  const said = ids.find((held) => (typeof held === "string" ? held : held.in) === RUN_KEY);
  return typeof said === "object" ? { in: RUN_KEY, as: said.as ?? "*" } : { in: RUN_KEY, as: said ? "*" : `${id}:*` };
};
export const RUN_KEY = "task.key";
/** Who is looking, when your app is asked for something. */
export type Asker = { id: string; name: string; through: "app" | "api" | "mcp" };

/** An entity of any kind of row. */
export interface AnyEntity {
  readonly vigie: "entity";
  readonly id: string;
  readonly options: EntityOptions<never>;
}
export interface Entity<Row = unknown> extends AnyEntity {
  readonly row: Refs<Row>;
  /** Its card and its name, for the one with this id. */
  at(id: Ref | string): Block;
}

/**
 * A thing of your business. Its ids become names that open its page, wherever they are met: in a log, a trace, a run, an
 * issue. The page tells its story across all of them.
 */
export const entity = <const T>(id: string, options: { /** What describes a row: a model, a table, a schema, or `{} as Order`. */ of?: T } & EntityOptions<RowOf<T>> = {}): Entity<RowOf<T>> => {
  const self: Entity<RowOf<T>> = {
    vigie: "entity",
    id,
    options: options as unknown as EntityOptions<never>,
    row: refs<RowOf<T>>(),
    at: (which) => ({ vigie: "block", block: "entity", entity: self, id: which }),
  };
  return made(self);
};
