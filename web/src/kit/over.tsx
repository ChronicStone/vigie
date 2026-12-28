import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWayBack } from "./back.ts";
import { Hole } from "./arrive.tsx";
import { IconButton } from "./button.tsx";
import { nameIn, Read } from "./ident.tsx";
import { usePopups } from "./later.ts";
import { useOverPage } from "./media.ts";
import { statusInk } from "./names.ts";
import css from "./over.module.css";
import { Page } from "./page-head.ts";
import { Block, type BlockProps } from "./sheet.tsx";

/** What is under the header of a block that has a height of its own: it scrolls there, and begins at its top for each one that is read. */
export function Scrolls({ of, children }: { /** Which one is read. */ of: string | null; children: ReactNode }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => { if (place.current) place.current.scrollTop = 0; }, [of]);
  return <div ref={place} className={css.inside}>{children}</div>;
}

/** What is read of a row, over its list. `title`: when it was, in mono. `main`: the one white button. The list keeps its width and is used as before. From the right, and over the page where the window has no room beside it, its button at the foot under a thumb. Inside, one column: <Happened>, <BrokeAt>, <Section>. `of`: which row, or null for none. Another one takes its place, and nothing slides. */
export function Over({ label, of, onClose, title, tag, tone, main, actions, children }: { main?: ReactNode; label: string; of: string | null; onClose: () => void; children?: ReactNode } & Pick<BlockProps, "title" | "tag" | "tone" | "actions">) {
  const covers = useOverPage();
  const parts = usePopups();
  const isOpen = of !== null;
  // It comes in when a row is chosen, not with the page.
  const [came, setCame] = useState({ isOpen, slides: false });
  if (came.isOpen !== isOpen) setCame({ isOpen, slides: true });
  useWayBack(isOpen && !covers);
  // As its tabs, the time stays in the header when nothing answers, and so does Close.
  const block = { list: true, tone, title: label, tabs: <h2 className={css.when}>{title}</h2>, tag };
  const close = <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />;
  if (covers) return parts && <parts.Drawer label={label} open={isOpen} onClose={onClose} closes><Page value={null}>{isOpen && <Block {...block} actions={<div className={css.steps}>{actions}{close}</div>} footer={main} ruled><Scrolls of={of}>{children}</Scrolls></Block>}</Page></parts.Drawer>;
  if (!isOpen) return null;
  return (
    <div className={css.over} data-slides={came.slides || undefined}>
      <Page value={null}>
        <Block {...block} actions={<>{main}<div className={css.steps}>{actions}{close}</div></>}>
          <Scrolls of={of}>{children}</Scrolls>
        </Block>
      </Page>
    </div>
  );
}

/** One thing to know of what happened: "Took", "31 s", and beside it what it is read against, "usually 1.2 s". */
export interface Fact { label: string; value: string; /** A route, a job: read as the name it is. */ as?: "status" | "name"; note?: string; /** Far from what it usually is. */ tone?: "warn"; /** The field it is the value of: a press keeps only what has it. */ field?: readonly [name: string, value: string] }
/** What happened, in its own words, and up to four facts under it. */
export function Happened({ says, facts, isError, isOn, onOnly }: { says: ReactNode; isError?: boolean; facts: readonly Fact[] | /** Their labels, while they come. */ { waiting: readonly string[] }; isOn: (name: string, value: string) => boolean; onOnly: (name: string, value: string) => void }) {
  return (
    <div data-piece="happened" className={css.happened}>
      <p data-error={isError || undefined}>{says}</p>
      <dl>
        {"waiting" in facts ? facts.waiting.map((label) => <div key={label}><dt>{label}</dt><dd><Hole w={72} /></dd></div>) : facts.map(({ label, value, as, note, tone, field }) => {
          const read = <b data-tone={tone} data-as={as}>{as === "status" ? <span data-ink={statusInk(value)}>{value}</span> : as ? <Read>{value}</Read> : value}</b>;
          return <div key={label} data-long={value.length > 16 || undefined}><dt>{label}</dt><dd title={value}>{field ? <button type="button" aria-pressed={isOn(...field)} onClick={() => onOnly(...field)}>{read}</button> : read}{note && <span>{note}</span>}</dd></div>;
        })}
      </dl>
    </div>
  );
}

/** One part of what is read there: its name, how many or how long, then what it holds, to the edges. */
export function Section({ title, sum, fills, plain, actions, children }: { title: string; /** What it holds is one drawing or a few lines: no line under its name. */ plain?: boolean; /** What it comes to, beside its name: "18 steps". */ sum?: ReactNode; /** It has the height that is left, and scrolls alone under its header. */ fills?: boolean; /** A Field, quiet IconButtons, or one Button. */ actions?: ReactNode; children: ReactNode }) {
  return (
    <section data-piece="section" className={css.section} data-fills={fills || undefined} data-plain={plain || undefined} aria-label={title}>
      <header><h3>{title}</h3>{sum && <span>{nameIn(sum)}</span>}{actions && <span className={css.actions}>{actions}</span>}</header>
      {fills ? <div className={css.rest}>{children}</div> : children}
    </section>
  );
}
