import { type Block } from "./block.ts";
import { type Asker } from "./entity.ts";
import { type Field, type Fields, type KindOf, type ValueOf } from "./field.ts";
import { type Permission } from "../../sdk/json/index.ts";
import { made } from "./made.ts";
import { type Ref } from "../../sdk/ref.ts";

type Values<F extends Fields> = { readonly [K in keyof F]: KindOf<F[K]> extends "secret" ? string : NonNullable<ValueOf<F[K]>> };
type Filled<F extends Fields> = { readonly [K in keyof F]: NonNullable<ValueOf<F[K]>> | Ref<ValueOf<F[K]>> | Ref<NonNullable<ValueOf<F[K]>>> | Ref<string> | Ref<number> };
/** Who pressed the button, and where. Vigie has checked that they may. */
export type Doing = { actor: Asker; environment: string };

type ActionOptions<W extends Fields, A extends Fields> = {
  /** Not optional, so a change that forgot its permission does not compile. */
  needs: Permission;
  title?: string;
  /** What it works on. The screen that shows the button fills it in. */
  with?: W;
  /** What to ask the person before it runs. */
  ask?: A;
  /** What will happen, said before it does. */
  confirm?: string;
} & (
  | { /** Runs in your app, where your models and your queue are. Never in Vigie. */ run: (input: Values<W> & Values<A>, doing: Doing) => unknown; post?: never }
  | { /** Or an address called with POST. The input is its body. */ post: string; run?: never }
);

export interface Action<W extends Fields = Fields> {
  readonly vigie: "action";
  readonly id: string;
  readonly options: ActionOptions<Readonly<Record<string, Field>>, Readonly<Record<string, Field>>>;
  /** The button, for one thing. */
  with(values: Filled<W>): Block;
}

/** Something a person can do from Vigie: a button on a page that shows it, with the right it needs and a line in the audit log each time it is pressed. */
export function action<const W extends Fields = {}, const A extends Fields = {}>(id: string, options: ActionOptions<W, A>): Action<W> {
  const self: Action<W> = { vigie: "action", id, options: options as never, with: (values) => ({ vigie: "block", block: "do", action: self as unknown as Action, with: values }) };
  return made(self);
}
