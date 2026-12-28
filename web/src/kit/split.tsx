import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { usePopups } from "./later.ts";
import { useSlim } from "./media.ts";
import { Page } from "./page-head.ts";
import css from "./sheet.module.css";

const [LEAST, MOST, KEPT] = [320, 720, "vigie-rail"];
const kept = () => Number(typeof localStorage === "undefined" ? 0 : localStorage.getItem(KEPT)) || null;
const held = (width: number) => Math.round(Math.min(MOST, Math.min(window.innerWidth * 0.6, Math.max(LEAST, width))));

type SplitProps = { /** Names what is beside the page: "Schedule", "Around this incident", "Queues". */ label: string; children: ReactNode };
type RailProps = SplitProps & { /** null: nothing is chosen, the page takes the whole width. What is on the left stays as it is. */ rail: ReactNode; open?: boolean; onClose?: () => void };
type LeadProps = SplitProps & { /** A narrow list on the left that chooses what is read. With nothing to read it has the whole width. */ lead: ReactNode; /** Its rows hold a drawing: under the name it takes a third, beside it more, `days` when it is one square a day, and half when the list is what is read. */ wide?: boolean | "third" | "days" | "half"; /** Up to 900 px there is room for one of the two: what was chosen, or else the list. */ open: boolean };

/** The page in two: a list and what is read of it (`lead`), or a page and a rail of blocks about it (`rail`). */
export const Split = (props: RailProps | LeadProps) => ("lead" in props ? <Led {...props} /> : <Railed {...props} />);

function Led({ label, lead, wide, open, children }: LeadProps) {
  const slim = useSlim();
  return (
    <div className={css.split} data-lead={children ? (wide === true ? "wide" : wide || "") : undefined} data-whole={children ? undefined : ""}>
      {(!slim || !open) && <aside className={css.column} data-scrolls="" aria-label={label}><Page value={null}>{lead}</Page></aside>}
      {children && (!slim || open) && <div className={css.column} data-scrolls="">{children}</div>}
    </div>
  );
}

/**
 * What you read on the left, a rail of blocks about it on the right. The room between them is dragged, or moved with the arrows, and stays where it was left.
 * Up to 900 px, for a list and its detail, give `open` and `onClose`: the rail comes up from the bottom when a row is pressed. Without them, for a page about one thing, its blocks follow under the main ones.
 */
function Railed({ label, rail, open, onClose, children }: RailProps) {
  const slim = useSlim();
  const parts = usePopups();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(kept);
  const drawer = slim && onClose !== undefined;
  // It comes in when something is chosen, not with the page.
  const [came, setCame] = useState({ has: rail !== null, slides: false });
  if (came.has !== (rail !== null)) setCame({ has: rail !== null, slides: true });
  const keep = (next: number) => {
    setWidth(held(next));
    localStorage.setItem(KEPT, String(held(next)));
  };
  const now = () => box.current?.lastElementChild?.getBoundingClientRect().width ?? 440;
  const drag = {
    onPointerDown: (event: PointerEvent<HTMLElement>) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); },
    onPointerMove: (event: PointerEvent<HTMLElement>) => { if (event.currentTarget.hasPointerCapture(event.pointerId) && box.current) keep(box.current.getBoundingClientRect().right - event.clientX); },
    onDoubleClick: () => { setWidth(null); localStorage.removeItem(KEPT); },
    onKeyDown: (event: KeyboardEvent) => {
      const by = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
      if (by) { event.preventDefault(); keep(now() + by); }
    },
  };
  return (
    <div ref={box} className={css.split} data-drawer={drawer || undefined} data-whole={rail === null || undefined} style={width ? ({ "--rail": `${width}px` } as CSSProperties) : undefined}>
      <div className={css.column} data-scrolls="">{children}</div>
      {rail === null && !drawer ? null : drawer ? (
        parts && <parts.Drawer label={label} open={Boolean(open)} onClose={onClose}><Page value={null}>{rail}</Page></parts.Drawer>
      ) : (
        <>
        <div className={css.handle} role="separator" aria-orientation="vertical" aria-label="Width of the rail" aria-valuemin={LEAST} aria-valuemax={MOST} aria-valuenow={width ?? 440} tabIndex={0} {...drag} />
        <aside className={`${css.column} ${css.rail}`} data-scrolls="" data-slides={came.slides || undefined} aria-label={label}>
          <Page value={null}>{rail}</Page>
        </aside>
        </>
      )}
    </div>
  );
}
