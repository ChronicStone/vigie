import { type ReactNode, useEffect, useRef } from "react";
import { fit, inksOf, paintFirst, paintStill } from "../access/sea.ts";
import css from "./night.module.css";
import { useTheme } from "./theme.ts";

/** The sea of the sign-in page, standing still, for a page that has nothing else to show. With `children` it is the first night of a project: no boat yet, and the way to have one under the lighthouse. */
export function Night({ children }: { children?: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const theme = useTheme();
  const isFirst = children !== undefined;
  useEffect(() => {
    const element = canvas.current!;
    const to = element.getContext("2d")!;
    const watch = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      fit(element, to, width, height);
      const inks = inksOf(element, theme === "light");
      if (isFirst) paintFirst(to, { width, height, level: height - 64, edge: 0, horizon: true }, inks, getComputedStyle(element).accentColor);
      else paintStill(to, { width, height, level: Math.round(height * 0.62), edge: 0, horizon: true }, inks);
    });
    watch.observe(element);
    return () => watch.disconnect();
  }, [theme, isFirst]);
  const sea = <canvas ref={canvas} className={css.sea} aria-hidden="true" />;
  return isFirst ? <div className={css.first} data-nothing="">{sea}{children}</div> : sea;
}
