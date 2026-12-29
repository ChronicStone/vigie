import { type ReactNode, useEffect, useRef } from "react";
import { fit, inksOf, paintOver } from "./sea.ts";
import { useTheme } from "../shell/theme.ts";
import css from "./lamp.module.css";

/** Over what was shared: since when it stands still, who shared it and until when, in the light of the lamp. */
export function Lamp({ title, children }: { title: ReactNode; children?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const words = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const element = canvas.current!;
    const to = element.getContext("2d")!;
    const watch = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      fit(element, to, width, height);
      const { offsetLeft, offsetWidth } = words.current!;
      paintOver(to, { width, height, level: height - 3, edge: offsetLeft + offsetWidth, horizon: true }, inksOf(element, theme === "light"), getComputedStyle(element).accentColor);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [theme]);
  return (
    <header className={css.top}>
      <canvas ref={canvas} aria-hidden="true" />
      <div ref={words}><h1>{title}</h1><p>{children}</p></div>
    </header>
  );
}
