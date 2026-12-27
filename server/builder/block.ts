import { type ComponentType } from "./component.ts";
import { type Action } from "./action.ts";
import { type DashboardDefinition, type Panel } from "./dashboard.ts";
import { type AnyEntity } from "./entity.ts";
import { type Field, type Fields } from "./field.ts";
import { type Flow } from "./flow.ts";
import { type Queryable, type Question } from "./query.ts";
import { type Ref, type Said } from "../../sdk/ref.ts";

/** A value with its meaning: `order.total`, `field.money(order.total, "EUR")`, or a sentence. */
export type FactValue = Said | Field;

/** What screens are made of, besides questions, panels and flows. */
export type Made =
  | { readonly vigie: "block"; readonly block: "facts"; readonly facts: Readonly<Record<string, FactValue>>; readonly title?: string }
  | { readonly vigie: "block"; readonly block: "link"; readonly label: string; readonly to: Said }
  | { readonly vigie: "block"; readonly block: "entity"; readonly entity: AnyEntity; readonly id: Ref | string }
  | { readonly vigie: "block"; readonly block: "component"; readonly load: () => Promise<{ default: ComponentType<never> }>; readonly props: Readonly<Record<string, unknown>> }
  | { readonly vigie: "block"; readonly block: "do"; readonly action: Action; readonly with: Readonly<Record<string, unknown>> }
  /** One that Vigie draws by itself. */
  | { readonly vigie: "block"; readonly block: "built-in"; readonly name: string }
  | { readonly vigie: "block"; readonly block: "rest"; readonly without: readonly string[] };

/** Anything a screen can show. An inner list puts its items side by side. */
export type Block = Made | Question | Queryable<Fields> | Flow<Fields> | Panel | Action | AnyEntity | DashboardDefinition | { readonly [group: string]: readonly Block[] } | readonly Block[];

/**
 * The blocks Vigie draws on a screen, by name. `page.attempts` places one. `...page` places all those you did not name, so a
 * block that a later version adds appears there. `...page.without("machines")` leaves some out.
 */
export type Page<Name extends string> = { readonly [N in Name]: Block } & Iterable<Block> & { without(...names: Name[]): Iterable<Block> };

export function pageOf<Name extends string>(names: readonly Name[]): Page<Name> {
  const rest = (without: readonly Name[]): Iterable<Block> => [{ vigie: "block", block: "rest", without }];
  const placed = Object.fromEntries(names.map((name): [string, Block] => [name, { vigie: "block", block: "built-in", name }]));
  return { ...placed, without: (...without: Name[]) => rest(without), [Symbol.iterator]: () => rest([])[Symbol.iterator]() } as Page<Name>;
}

/** Words and values, side by side. */
export const facts = (facts: Readonly<Record<string, FactValue>>, options: { title?: string } = {}): Block => ({ vigie: "block", block: "facts", facts, ...options });
/** A way out: your admin, a file, a provider's console. */
export const link = (label: string, to: Said): Block => ({ vigie: "block", block: "link", label, to });
