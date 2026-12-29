import { shortRelease } from "../../../server/lib/short-release.ts";
import { Go } from "@web/lib/go.tsx";
import { at as when } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Block, ButtonLink, Hole, Ident, Pairs } from "../kit/index.ts";

/** What a release did to the thing of the page: since when, and each figure before and after. `isBad`: this one is what is wrong now. */
export type Did = { version: string; at: number; did: (readonly [name: string, value: string, isBad?: boolean])[] };
/** The names of its lines, for the next wait: none when no release did it. */
export const namesOf = (release: Did | null) => release?.did.map(([name]) => name) ?? [];

/** The release that brought it, or changed it: its name, since when, and what moved. `waiting`: the lines it had last time. */
export function Brought({ span, fills, of, waiting }: { /** It ends its column: its lines share the room there is. */ fills?: boolean; /** Left out in a rail. */ span?: 6 | 12; /** null: no release did it. Left out while it is on its way. */ of: Did | null | undefined; waiting: readonly string[] }) {
  if (of === undefined) return waiting.length > 0 && <Block span={span} fills={fills} kind="release" title={<Hole w={168} />} actions={<Hole w={104} as="control" />}><Pairs waiting={waiting} /></Block>;
  return of && (
    <Block span={span} fills={fills} kind="release" title={<Ident as="text">{shortRelease(of.version)}</Ident>} meta={`live since ${when(of.at)}`} actions={<ButtonLink render={<Go {...toOf({ is: "release", name: of.version })} />}>Open release</ButtonLink>}>
      <Pairs rows={of.did.map(([name, value, isBad]) => [name, <Amount key={name} bad={isBad}>{value}</Amount>] as const)} />
    </Block>
  );
}
