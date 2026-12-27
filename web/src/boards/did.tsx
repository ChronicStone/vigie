import type { ReactNode } from "react";
import type { Tile } from "../../../server/boards/board.ts";
import { PixelIcon } from "../kit/index.ts";
import { kindOf } from "./body.tsx";
import css from "./builder.module.css";

/** One change to one chart: its name on a line of its own, what was done under it, and one thing at the end. Every row is as tall. */
export function Did({ tile, said, why, onShow, children }: { tile: Tile | undefined; said: string; why?: string; /** Left out: the chart is not there any more, and its row is quieter. */ onShow?: () => void; children: ReactNode }) {
  const name = tile?.title || "Chart";
  return (
    <div className={css.did} data-gone={!onShow || undefined} title={why}>
      {tile && <PixelIcon kind={kindOf(tile)} plain={!onShow} head={Boolean(onShow)} size={12.6} />}
      <span>
        {onShow ? <button type="button" onClick={onShow} title={name}>{name}</button> : <b title={name}>{name}</b>}
        <small>{said}</small>
      </span>
      {children}
    </div>
  );
}
