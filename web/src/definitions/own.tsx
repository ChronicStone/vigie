import { Card, Numbers, Panel } from "./blocks.tsx";
import type { Subject } from "@web/lib/definitions.ts";
import type { Values } from "./named.tsx";
import type { Piece } from "./order.ts";

/** Something the definitions added. */
export default function Own({ piece, of, values }: { piece: Exclude<Piece, { is: "built" }>; of: Subject; values: Values }) {
  switch (piece.is) {
    case "card":
      return <Card piece={piece} values={values} screen={of} />;
    case "figures":
      return <Numbers piece={piece} subject={of} />;
    case "panel":
      return <Panel piece={piece} subject={of} />;
  }
}
