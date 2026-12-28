import { Go } from "@web/lib/go.tsx";
import { toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, Ident, Pairs } from "../kit/index.ts";

/** What a release did to the thing of the page: since when, and each figure before and after. */
export type Did = { version: string; did: (readonly [name: string, value: string])[] };
/** The names of its lines, for the next wait: none when no release did it. */
export const namesOf = (release: Did | null) => release?.did.map(([name]) => name) ?? [];

/** The release that brought it, or made it worse. `waiting`: the lines it had last time. */
export function Brought({ span, of, waiting }: { /** Left out in a rail. */ span?: 6 | 12; /** null: no release did it. Left out while it is on its way. */ of: Did | null | undefined; waiting: readonly string[] }) {
  if (of === undefined) return waiting.length > 0 && <Block span={span} kind="release" title="Release"><Pairs waiting={waiting} /></Block>;
  return of && <Block span={span} kind="release" title="Release" meta={<Ident as="release">{of.version}</Ident>} actions={<ButtonLink render={<Go {...toOf({ is: "release", name: of.version })} />}>Open</ButtonLink>}><Pairs rows={of.did} /></Block>;
}
