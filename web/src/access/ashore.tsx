import { useEffect, useRef, type ReactNode } from "react";
import { Kit } from "../kit/index.ts";
import { useTheme } from "../shell/theme.ts";
import css from "./ashore.module.css";
import { fit, inksOf, paintDoor } from "./sea.ts";

/** A page outside the frame: one sheet in the light of the lighthouse. `isAway`: the lamp is turned from someone who may not come in. */
export function Ashore({ title, note, footer, isAway = false, children }: { title: ReactNode; note?: ReactNode; footer?: ReactNode; isAway?: boolean; children?: ReactNode }) {
  return (
    <Kit theme={useTheme()}>
      <div className={css.page}>
        <Lighthouse isAway={isAway} />
        <main className={css.sheet}>
          <header className={css.head}><h1>{title}</h1>{note && <p>{note}</p>}</header>
          {children}
          {footer && <footer className={css.foot}>{footer}</footer>}
        </main>
      </div>
    </Kit>
  );
}

function Lighthouse({ isAway }: { isAway: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const element = canvas.current!;
    const to = element.getContext("2d")!;
    const watch = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      fit(element, to, width, height);
      paintDoor(to, { width, height }, inksOf(element, theme === "light"), getComputedStyle(element).accentColor, isAway);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [theme, isAway]);
  return <canvas ref={canvas} className={css.lighthouse} aria-hidden="true" />;
}
