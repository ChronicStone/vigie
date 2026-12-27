import type { CSSProperties } from "react";
import type { Listed, Picture, Place, SmallTile } from "@server/api/boards.ts";
import type { Look } from "@server/boards/board.ts";
import { stepPath } from "../kit/step.ts";
import css from "./list.module.css";

const [WIDE, HIGH] = [100, 100];
const inked = (bad: boolean) => ({ "--c": bad ? "var(--k-bad)" : "var(--k-data-1)", "--fill": bad ? "var(--k-fill-bad)" : "var(--k-fill)" }) as CSSProperties;
const LINES = ["var(--k-data-1)", "var(--k-data-4)", "var(--k-data-5)", "var(--k-data-2)", "var(--k-data-6)"];
type Values = SmallTile["lines"][number]["values"];

const highest = (lines: readonly { values: Values }[]) => Math.max(...lines.flatMap(({ values }) => values.map((value) => value ?? 0)), 0) || 1;
/** A chart no larger than a thumb: its real shape, and none of its words. */
export function Small({ tile }: { tile: SmallTile }) {
  return <svg viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none" aria-hidden="true"><Marks tile={tile} /></svg>;
}
function Marks({ tile: { as, lines, moments } }: { tile: SmallTile }) {
  if (moments) {
    const most = Math.max(...moments.flat(), 1);
    const [w, h] = [WIDE / moments.length, HIGH / (moments[0]?.length ?? 1)];
    return moments.flatMap((sizes, x) => sizes.map((many, y) => <rect key={`${x}.${y}`} className={css.cell} x={x * w} y={HIGH - (y + 1) * h} width={w * 0.92} height={h * 0.94} opacity={many ? 0.18 + 0.82 * Math.sqrt(many / most) : 0.05} />));
  }
  // A figure without a past: its place, and nothing it does not say.
  if (as === "number" && !lines[0]?.values.length) return <rect className={css.bar} data-quiet="" x={7} y={30} width={38} height={26} />;
  if (as === "top" || as === "table" || !lines.length) {
    const values = lines[0]?.values.map((value) => value ?? 0) ?? [92, 71, 54, 33, 20];
    const top = Math.max(...values) || 1;
    return values.slice(0, 5).map((value, i) => <rect key={i} className={css.bar} data-quiet={as !== "top" || undefined} x={4} y={6 + i * 18.6} width={Math.max(1, (value / top) * 90)} height={9} />);
  }
  const top = highest(lines);
  if (as === "bars" || as === "area") {
    const [whole, ...parts] = lines;
    const wide = WIDE / Math.max(1, whole!.values.length);
    return whole!.values.map((value, i) => {
      const height = ((value ?? 0) / top) * (HIGH - 6);
      const bad = parts.reduce((sum, part) => sum + (part.bad ? (part.values[i] ?? 0) : 0), whole!.bad ? (value ?? 0) : 0);
      const red = Math.min(height, (bad / top) * (HIGH - 6));
      return value ? <g key={i}>{height > red && <rect className={css.bar} x={i * wide} y={HIGH - height + red} width={wide * 0.76} height={Math.max(1, height - red)} />}{red > 0 && <rect className={css.broken} x={i * wide} y={HIGH - height} width={wide * 0.76} height={Math.max(1.5, red)} />}</g> : null;
    });
  }
  if (lines.length === 1) {
    const { line, rest, area } = stepPath(lines[0]!.values, WIDE, HIGH, top * 1.08);
    return <g style={inked(lines[0]!.bad)}><path className={css.area} d={area} /><path className={css.rest} d={rest} /><path className={css.line} d={line} /></g>;
  }
  return lines.map(({ values, bad }, i) => <path key={i} className={css.line} style={{ "--c": bad ? "var(--k-bad)" : LINES[i % LINES.length] } as CSSProperties} d={stepPath(values, WIDE, HIGH, top * 1.08).line} />);
}

/** One that came and has nothing: the line of zero. What waits is drawn as what will come, so the two are never taken for each other. */
const Nothing = () => <svg className={css.zero} viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none"><path d={`M4 ${HIGH / 2}H${WIDE - 4}`} /></svg>;
/** The place of a chart that has not come: bars where a list or a figure will be, the lines of the scale for the rest. */
const Coming = ({ as }: { as: Look }) => <svg className={css.place} viewBox={`0 0 ${WIDE} ${HIGH}`} preserveAspectRatio="none">{as === "number" ? <rect x={7} y={30} width={38} height={26} /> : as === "top" || as === "table" ? [90, 69, 53, 32, 20].map((width, i) => <rect key={i} x={4} y={6 + i * 18.6} width={width} height={9} />) : [0, 1, 2, 3].map((i) => <path key={i} d={`M0 ${14 + i * 24}H${WIDE}`} />)}</svg>;

const part = (value: number) => `${(value * 100).toFixed(3)}%`;
const placeIn = ({ x, y, w, h }: Place): CSSProperties => ({ left: part(x), top: part(y), width: part(w), height: part(h) });
/** A dashboard as it is, small: the same places, the same steps. They stand before its figures; `lost`: those will not come. */
export function BoardPicture({ bands, picture, lost }: { bands: Listed["bands"]; picture: Picture | undefined; lost: boolean }) {
  return (
    <div className={css.picture} data-waits={picture || lost ? undefined : ""} aria-hidden="true">
      {(picture?.bands ?? bands).map(({ height, tiles }: { height: number; tiles: (Place | SmallTile)[] }, i) => (
        <div key={i} style={{ flexGrow: height }}>
          {tiles.map((tile) => <div key={tile.id} data-left={tile.x === 0 || undefined} data-top={tile.y === 0 || undefined} style={placeIn(tile)}>{!("lines" in tile) ? <Coming as={tile.as} /> : tile.none ? <Nothing /> : <Small tile={tile} />}</div>)}
        </div>
      ))}
    </div>
  );
}
