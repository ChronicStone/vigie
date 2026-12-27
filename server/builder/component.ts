import { type Block } from "./block.ts";
import { made } from "./made.ts";
import { type DataOf, type Question } from "./query.ts";
import { type Ref } from "../../sdk/ref.ts";

/** What React calls a component, without needing React here. */
export type ComponentType<Props> = ((props: Props, ...rest: never) => unknown) | (abstract new (props: Props, ...rest: never) => { render(): unknown });
type PropsOf<C> = C extends ComponentType<infer Props> ? Props : never;
/** A value, a reference to one, or a question. A question is answered first: the component is drawn once there is something to draw. */
type Given<V> = V | Ref<V> | Question<Extract<V, DataOf<Question>>>;

/**
 * Your own React component. It is bundled when definitions are sent, and runs in a frame of its own: it sees its props and
 * nothing else of Vigie.
 *
 *     component(() => import("./parcel-map"), { parcel: run.payload.parcelId })
 */
export const component = <C extends ComponentType<never>>(load: () => Promise<{ default: C }>, props: { [K in keyof PropsOf<C>]: Given<PropsOf<C>[K]> }): Block => made({ vigie: "block", block: "component", load, props: props as Readonly<Record<string, unknown>> });
