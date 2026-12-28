import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWayBack } from "./back.ts";
import { IconButton } from "./button.tsx";
import { usePopups } from "./later.ts";
import { useSlim } from "./media.ts";
import css from "./over.module.css";
import { Page } from "./page-head.ts";
import { Block, type BlockProps } from "./sheet.tsx";

/** What is read of a row, over its list: the list keeps its width and is used as before. From the right, and from the bottom where the window has no room beside it. `of`: which row, or null for none. Another one takes its place, and nothing slides. */
export function Over({ label, of, onClose, facts, title, actions, children, ...block }: { label: string; of: string | null; onClose: () => void; /** `<Figures>`, which stay in view. */ facts?: ReactNode; children?: ReactNode } & Pick<BlockProps, "title" | "tag" | "actions">) {
  const slim = useSlim();
  const parts = usePopups();
  const isOpen = of !== null;
  // It comes in when a row is chosen, not with the page.
  const [came, setCame] = useState({ isOpen, slides: false });
  if (came.isOpen !== isOpen) setCame({ isOpen, slides: true });
  const inside = useRef<HTMLDivElement>(null);
  useEffect(() => { if (inside.current) inside.current.scrollTop = 0; }, [of]);
  useWayBack(isOpen && !slim);
  if (slim) return parts && <parts.Drawer label={label} open={isOpen} onClose={onClose}><Page value={null}>{isOpen && <Block title={title} actions={actions} {...block}>{facts}<div className={css.inside}>{children}</div></Block>}</Page></parts.Drawer>;
  if (!isOpen) return null;
  return (
    <aside className={css.over} data-slides={came.slides || undefined} aria-label={label}>
      <Page value={null}>
        <Block list title={title} actions={<>{actions}<IconButton kind="quiet" icon="close" label="Close" onClick={onClose} /></>} {...block}>
          {facts}
          <div ref={inside} className={css.inside}>{children}</div>
        </Block>
      </Page>
    </aside>
  );
}
