import { useEffect, useRef, type ReactNode } from "react";
import { Kit } from "../kit/index.ts";
import { useTheme } from "../shell/theme.ts";
import css from "./ashore.module.css";
import { fit, inksOf, launch, paint, paintStill, type Shore } from "./sea.ts";

/** A page outside the frame: one ruled sheet whose rules cross the page. The lower one is the horizon. */
export function Ashore({ title, note, footer, children }: { title: ReactNode; note?: ReactNode; footer?: ReactNode; children?: ReactNode }) {
  const sheet = useRef<HTMLElement>(null);
  return (
    <Kit theme={useTheme()}>
      <div className={css.page}>
        <div className={css.rules} />
        <Sea sheet={sheet} />
        <main ref={sheet} className={css.sheet}>
          {["top left", "top right", "bottom left", "bottom right"].map((corner) => <i key={corner} className={css.cross} data-at={corner} />)}
          <header className={css.head}><Lighthouse /><div><h1>{title}</h1>{note && <p>{note}</p>}</div></header>
          {children}
          {footer && <footer className={css.foot}>{footer}</footer>}
        </main>
      </div>
    </Kit>
  );
}

function Sea({ sheet }: { sheet: React.RefObject<HTMLElement | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const element = canvas.current!;
    const page = element.parentElement!;
    const to = element.getContext("2d")!;
    const inks = inksOf(element, theme === "light");
    const isStill = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const measure = (): Shore => {
      const [width, height] = [page.clientWidth, page.clientHeight];
      const { bottom, right } = sheet.current!.getBoundingClientRect();
      const top = page.getBoundingClientRect().top;
      fit(element, to, width, height);
      return { width, height, level: Math.round(bottom - top + (width < 700 ? 96 : 0)), edge: right, horizon: width < 700 };
    };
    let shore = measure();
    const boats = launch(shore);
    let aim: number | null = null;
    let pointer: number | null = null;
    let last = performance.now();
    let frame = 0;
    const sail = (now: number) => {
      aim = paint(to, shore, boats, inks, Math.min(0.05, (now - last) / 1000), aim, pointer);
      last = now;
      frame = requestAnimationFrame(sail);
    };
    if (isStill) paintStill(to, shore, inks);
    else frame = requestAnimationFrame(sail);
    const watch = new ResizeObserver(() => { shore = measure(); if (isStill) paintStill(to, shore, inks); });
    watch.observe(page);
    watch.observe(sheet.current!);
    const follow = (event: PointerEvent) => { pointer = event.clientX; };
    if (!isStill) addEventListener("pointermove", follow);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); removeEventListener("pointermove", follow); };
  }, [theme, sheet]);
  return <canvas ref={canvas} className={css.sea} aria-hidden="true" />;
}

/** The mark at the size where its lantern, gallery and rock can be told apart. */
function Lighthouse() {
  return (
    <svg className={css.mark} viewBox="0 0 12 12" aria-hidden="true">
      <path fill="var(--k-muted)" d="M5 0h2v1h1v1H4V1h1zM2 4h8v1H8v3h1v3h2v1H1v-1h2V8h1V5H2z" />
      <path fill="var(--k-lit)" d="M4 2h4v2H4z" />
    </svg>
  );
}
