import type { Apart, TraceApart, TraceBox } from "@server/api/trace-list.ts";
import * as say from "@web/lib/say.ts";
import { type Asked, Answer, Block, IconButton, Legend, Line, Lines, Measure, Meter, Read } from "../kit/index.ts";
import { moment } from "../kit/chart/format.ts";

type Drawn = { box: TraceBox; onOnly: (field: string, value: string) => void; /** Left out on a phone, where the drawer has its own. */ onClose?: () => void };

/** The traces in the box against the others of the same moments. Pressing a line keeps only what carries it. */
export const ApartRail = ({ of, ...drawn }: { of: Asked<TraceApart> } & Drawn) => <Answer of={of} waiting={<Whole {...drawn} />}>{(found) => <Whole of={found} {...drawn} />}</Answer>;

const SHOWN = [{ id: "in", label: "In the box" }, { id: "out", label: "Others" }] as const;
function Whole({ of, box, onOnly, onClose }: { of?: TraceApart } & Drawn) {
  const at = (time: number) => moment(time, 60_000, [box.from, box.to], false);
  const none = of?.traces === 0;
  return (
    <>
      <Block kind="find" title="In the box" meta={of && say.times(of.traces, "trace")} actions={onClose && <IconButton kind="quiet" icon="close" label="Clear the box" onClick={onClose} />}>
        {!none && (of ? <Measure {...say.read(say.length(of.middle))} label="p50" aside={`${at(box.from)} to ${at(box.to)}`} /> : <Measure />)}
      </Block>
      {!none && (of?.apart.length === 0 ? <Block kind="steps" title="Nothing sets them apart" /> : (
        <Block kind="steps" title="Set apart by" actions={<Legend of={SHOWN} />}>
          {of ? <Lines label="Set apart by">{of.apart.map((one, nth) => <Trait key={`${one.field} ${one.value}`} of={one} nth={nth} onOnly={onOnly} />)}</Lines> : <Lines label="Set apart by" waiting />}
        </Block>
      ))}
    </>
  );
}

const Trait = ({ of, nth, onOnly }: { of: Apart; nth: number; onOnly: Drawn["onOnly"] }) => (
  <Line nth={nth} name={<Read>{of.said}</Read>} note={of.label} figure={say.read(say.share(of.inside))} bad={of.field === "error"} onPress={() => onOnly(of.field, of.said)}
    state={<Meter value={of.inside} of={1} limit={of.others} bad={of.field === "error"} label={`${say.share(of.inside)} in the box, ${say.share(of.others)} of the others`} />} />
);
