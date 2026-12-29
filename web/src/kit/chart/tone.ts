import type { CSSProperties } from "react";
import type { Tone } from "./chart.tsx";

/** Its ink, and what stands under its curve: a wash, and the dots on it. */
export const hueOf = (tone: Tone) => (tone === "bad" || tone === "warn" ? `var(--k-${tone})` : `var(--k-data-${tone})`);
export const toneStyle = (tone: Tone) => { const of = tone === "bad" ? "bad" : "blue"; return { "--tone": hueOf(tone), "--soft": `var(--k-${of}-soft)`, "--dots": `var(--k-${of}-dots)` } as CSSProperties; };
