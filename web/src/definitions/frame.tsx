import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "@web/shell/theme.ts";
import { Block, Pad, Section } from "../kit/index.ts";
import { useLayouts } from "@web/lib/definitions.ts";
import css from "./definitions.module.css";

/** The colours a component can use, by the names it knows them by: `color: var(--ink)`. */
const COLOURS = { "--ink": "--k-lit", "--text": "--k-text", "--muted": "--k-muted", "--line": "--k-line", "--ground": "--k-ground", "--blue": "--k-blue", "--bad": "--k-bad" };
const TALLEST = 1600;

/** A React component of the team's own, in a frame that sees its props and nothing else of Vigie. */
export function Frame({ name, title, props, span, isPart }: { /** Of a drawer, whose parts have no box. */ isPart?: boolean; name: string; title: string; /** Undefined until its questions are answered. */ props: Record<string, unknown> | undefined; span: 3 | 4 | 6 | 12 }) {
  const { layouts } = useLayouts();
  const theme = useTheme();
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const [height, setHeight] = useState(0);
  const given = useMemo(() => props && JSON.stringify(props), [props]);
  useEffect(() => {
    const hear = ({ origin, source, data }: MessageEvent<{ vigie?: string; height?: number }>) => {
      // A sandboxed frame has an opaque origin ("null"). Refuse messages if it ever navigated elsewhere.
      if (origin !== "null" || source !== frame.current?.contentWindow || typeof data !== "object" || data === null) return;
      if (data.vigie === "ready") setReady(true);
      if (data.vigie === "height" && typeof data.height === "number") setHeight(Math.min(TALLEST, Math.max(0, Math.ceil(data.height))));
    };
    addEventListener("message", hear);
    return () => removeEventListener("message", hear);
  }, []);
  useEffect(() => {
    if (!ready || !given || !frame.current) return;
    const style = getComputedStyle(frame.current);
    const colours = Object.fromEntries(Object.entries(COLOURS).map(([known, ours]) => [known, style.getPropertyValue(ours)]));
    // The frame has no address of its own to name here. What it is given is what the team put in it.
    frame.current.contentWindow?.postMessage({ vigie: "props", theme, colours, props: JSON.parse(given) as object }, "*");
  }, [ready, given, theme]);
  const drawn = (
      <Pad>
        <iframe key={layouts.components[name]} ref={frame} className={css.frame} title={title} sandbox="allow-scripts" src={`/api/definitions/component?name=${encodeURIComponent(name)}&version=${layouts.components[name] ?? ""}`} style={{ height: height || 120, colorScheme: theme }} />
      </Pad>
  );
  return isPart ? <Section plain title={title}>{drawn}</Section> : <Block span={span} kind="class" title={title}>{drawn}</Block>;
}
