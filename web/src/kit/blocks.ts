import type { CSSProperties } from "react";

/** What is drawn in blocks is one path for each colour, or one element. Never a node for each block. */
export const block = (x: number, y: number, wide: number, tall: number) => `M${x} ${y}h${wide}v${tall}h-${wide}z`;

/** So many on one another, from the foot up: 3 high, 1 apart. */
export const stack = (x: number, foot: number, blocks: number, wide = 4) => Array.from({ length: blocks }, (_, i) => block(x, foot - i * 4 - 3, wide, 3)).join("");

/**
 * A length in blocks, 6 px every 8, for `.blocks` of blocks.module.css. Each part goes as far as `to`, from 0 to 1 of the whole, to the nearest block, and has at least one.
 * It is one gradient behind one mask, so it follows the width of its column without being measured.
 */
export function blocksOf(parts: readonly { to: number; hue: string }[]): CSSProperties {
  let end = "0px";
  const stops = parts.map(({ to, hue }, i) => {
    end = `min(100% - ${(parts.length - 1 - i) * 8}px, max(${end} + 8px, round(${Math.min(1, Math.max(0, to)) * 100}%, 8px)))`;
    // It ends inside the gap: on the edge of the next block a part of a pixel would be lit.
    return `${hue} 0 calc(${end} - 1px)`;
  });
  return { "--blocks": `linear-gradient(90deg, ${[...stops, "var(--k-track) 0"].join(", ")})` } as CSSProperties;
}
