import { useEffect, useRef } from "react";
import { fit, inksOf, paintStill } from "../access/sea.ts";
import css from "./night.module.css";
import { useTheme } from "./theme.ts";

/** The sea of the sign-in page, standing still, for a page that has nothing else to show. */
export function Night() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  useEffect(() => {
    const element = canvas.current!;
    const to = element.getContext("2d")!;
    const watch = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      fit(element, to, width, height);
      paintStill(to, { width, height, level: Math.round(height * 0.62), edge: 0, horizon: true }, inksOf(element, theme === "light"));
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [theme]);
  return <canvas ref={canvas} className={css.sea} aria-hidden="true" />;
}
