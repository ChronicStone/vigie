import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWayBack } from "./back.ts";
import { IconButton } from "./button.tsx";
import { nameIn } from "./ident.tsx";
import { usePopups } from "./later.ts";
import { useSlim } from "./media.ts";
import css from "./over.module.css";
import { Page } from "./page-head.ts";
import { Block, type BlockProps } from "./sheet.tsx";

/** What is read of a row, over its list. `title`: when it was, in mono. `main`: the one white button, at the foot under a thumb. The list keeps its width and is used as before. From the right, and from the bottom where the window has no room beside it. Inside, one column of `<Section>`. `of`: which row, or null for none. Another one takes its place, and nothing slides. */
export function Over({ label, of, onClose, title, tag, main, actions, children }: { main?: ReactNode; label: string; of: string | null; onClose: () => void; children?: ReactNode } & Pick<BlockProps, "title" | "tag" | "actions">) {
  const slim = useSlim();
  const parts = usePopups();
  const isOpen = of !== null;
  // It comes in when a row is chosen, not with the page.
  const [came, setCame] = useState({ isOpen, slides: false });
  if (came.isOpen !== isOpen) setCame({ isOpen, slides: true });
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => { if (inside.current) inside.current.scrollTop = 0; }, [of]);
  useWayBack(isOpen && !slim);
  // As its tabs, the time stays in the header when nothing answers, and so does Close.
  const block = { list: true, title: label, tabs: <h2 className={css.when}>{title}</h2>, tag };
  const close = <IconButton kind="quiet" icon="close" label="Close" onClick={onClose} />;
  if (slim) return parts && <parts.Drawer label={label} open={isOpen} onClose={onClose} closes><Page value={null}>{isOpen && <Block {...block} actions={<>{actions}{close}</>} footer={main} ruled><div ref={inside} className={css.inside}>{children}</div></Block>}</Page></parts.Drawer>;
  if (!isOpen) return null;
  return (
    <div className={css.over} data-slides={came.slides || undefined}>
      <Page value={null}>
        <Block {...block} actions={<>{main}{actions}{close}</>}>
          <div ref={inside} className={css.inside}>{children}</div>
        </Block>
      </Page>
    </div>
  );
}

/** One part of what is read there: its name on a line of its own, then what it holds, to the edges. */
export function Section({ title, sum, actions, children }: { title: string; /** What it comes to, at the end of its line: "485 ms". */ sum?: ReactNode; /** Quiet IconButtons, or one Button. */ actions?: ReactNode; children: ReactNode }) {
  return (
    <section data-piece="section" className={css.section} aria-label={title}>
      <header><h3>{title}</h3>{sum && <span>{nameIn(sum)}</span>}{actions && <span className={css.actions}>{actions}</span>}</header>
      {children}
    </section>
  );
}
