/** Measures a page against DESIGN.md: what an eye calls sloppy, said in pixels. Read in the page itself, in both themes. */
import type { Page } from "playwright-core";
import { TOKENS } from "./reading.ts";

/** What is off, one line each: its kind in capitals, then where. */
export const offOf = (page: Page): Promise<string[]> =>
  page.evaluate((tokens) => {
    const out: string[] = [];
    const main = document.querySelector("main") ?? document.body;
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const known = new Map<string, number[]>();
    /** Any colour CSS can write, as red, green, blue and how solid. */
    const colour = (written: string) => {
      if (!known.has(written)) { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = written; canvas.fillRect(0, 0, 1, 1); known.set(written, [...canvas.getImageData(0, 0, 1, 1).data]); }
      return known.get(written)!;
    };
    const light = ([r, g, b]: number[]) => { const part = (value: number) => ((value /= 255) <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4); return 0.2126 * part(r!) + 0.7152 * part(g!) + 0.0722 * part(b!); };
    const probe = main.appendChild(document.createElement("i"));
    const token = (name: string) => { probe.style.color = `var(${name}, #000)`; return colour(getComputedStyle(probe).color); };
    // A name of code carries the inks of reading, exactly those. Nothing else may.
    const inks = [...tokens, "k-read-added", "k-read-removed"].map((one) => token(`--${one}`));
    // One state, said in a word: it is well, or it needs an eye. The other words are blue, or red.
    const states = ["--k-ok-ink", "--k-warn-ink"].map(token);
    const ground = token("--k-ground");
    probe.remove();
    const under = (element: Element | null) => {
      const layers: number[][] = [];
      for (let up = element; up; up = up.parentElement) { const layer = colour(getComputedStyle(up).backgroundColor); if (layer[3]! > 0) { layers.push(layer); if (layer[3] === 255) break; } }
      return layers.reverse().reduce((below, layer) => below.map((value, i) => value + (layer[i]! - value) * (layer[3]! / 255)), ground.slice(0, 3));
    };
    /** Its ground is a picture or a gradient: it cannot be read from the styles. */
    const isPainted = (element: Element) => { for (let up: Element | null = element; up; up = up.parentElement) { const style = getComputedStyle(up); if (style.backgroundImage !== "none") return true; if (colour(style.backgroundColor)[3] === 255) return false; } return false; };
    const isInk = (element: Element, said: number[]) => !!element.closest("[data-ink], [data-read], [data-name], [data-written], pre") && inks.some((ink) => ink.every((value, i) => Math.abs(value - said[i]!) < 3));

    type Text = { element: HTMLElement; said: string; left: number; right: number; top: number };
    const texts: Text[] = [];
    /** Blocks whose code was said to run off already. */
    const spilt = new Set<Element>();
    for (const element of main.querySelectorAll<HTMLElement>("*")) {
      const style = getComputedStyle(element);
      if (element.closest("svg, [aria-hidden=true] > svg") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const node = [...element.childNodes].find((child) => child.nodeType === Node.TEXT_NODE && child.textContent!.trim());
      if (!node) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const box = range.getBoundingClientRect();
      if (box.width < 2 || box.height < 2) continue;
      const said = node.textContent!.trim().replace(/\s+/g, " ").slice(0, 40);
      texts.push({ element, said, left: box.left, right: box.right, top: box.top });
      const isCode = !!element.closest("pre, code, [data-code]");
      const isKey = !!element.closest("kbd") || (box.width < 24 && box.height < 24 && said.length < 3);
      // 40 is the figure a page is about, `<Measure main>`: one on a page, and nothing else.
      if (!["12px", "13px", "14px", "16px", "18px", "22px", "26px"].includes(style.fontSize) && !(style.fontSize === "40px" && element.closest("[data-piece=measure][data-main]")) && !isKey && !(innerWidth <= 600 && element.matches("input, textarea"))) out.push(`SIZE ${style.fontSize} "${said}"`);
      if (isCode && style.textOverflow !== "ellipsis" && !element.closest("[role=row], tr")) for (let up: HTMLElement | null = element; up && up !== main; up = up.parentElement) if (up.scrollWidth > up.clientWidth + 2 && getComputedStyle(up).overflowX !== "visible") { if (!spilt.has(up)) out.push(`CODE runs off its block "${said}"`); spilt.add(up); break; }
      const ink = colour(style.color);
      const below = under(element);
      const mixed = ink.slice(0, 3).map((value, i) => below[i]! + (value - below[i]!) * (ink[3]! / 255));
      const [high, low] = [light(mixed), light(below)].toSorted((a, b) => b - a) as [number, number];
      const contrast = (high + 0.05) / (low + 0.05);
      const isOff = !!element.closest("[aria-disabled=true], :disabled, [data-off]");
      if (contrast < 4.5 && !isPainted(element) && !isOff) out.push(`FAINT ${contrast.toFixed(1)}:1 "${said}"`);
      if (!isCode && !isInk(element, ink) && !states.some((state) => state.every((value, i) => Math.abs(value - ink[i]!) < 3))) {
        const [r, g, b] = mixed as [number, number, number];
        const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
        if (most - least > 40) {
          const hue = most === r ? (((g - b) / (most - least)) * 60 + 360) % 360 : most === g ? ((b - r) / (most - least)) * 60 + 120 : ((r - g) / (most - least)) * 60 + 240;
          if (!(hue > 195 && hue < 230) && !(hue > 335 || hue < 12)) out.push(`HUE ${Math.round(hue)} "${said}"`);
        }
      }
    }
    const families = new Set(texts.map(({ element }) => getComputedStyle(element).fontFamily.split(",")[0]!.replaceAll('"', "")));
    if (families.size > 2) out.push(`FONTS ${[...families].join(", ")}`);

    // A name of a few words that breaks because a tag or a button stands on its row.
    for (const { element, said } of texts) {
      if (element.textContent!.trim().split(/\s+/).length > 4 || element.closest("p, pre, code, textarea, dt, dd, [role=dialog] form")) continue;
      const range = document.createRange();
      range.selectNodeContents(element);
      // A small unit beside a big figure begins lower, on the same line.
      const boxes = [...range.getClientRects()].filter(({ width }) => width > 1);
      if (new Set(boxes.map(({ top }) => Math.round(top))).size < 2 || boxes.at(-1)!.top < boxes[0]!.bottom - 4) continue;
      const mine = element.getBoundingClientRect();
      // A figure has a cell for itself, and may take two lines there: the figure beside it is not on its row.
      const row = element.closest("[role=row], tr, li, header, a, button, label, [data-figures] > *") ?? element.parentElement!.parentElement;
      if (texts.some((other) => other.element !== element && row?.contains(other.element) && !element.contains(other.element) && !other.element.contains(element) && other.left >= mine.right - 1 && other.left - mine.right < 60 && other.top + 8 > mine.top && other.top < mine.bottom)) out.push(`BREAKS IN TWO "${said}"`);
    }
    // One list, one height. What draws a picture in small is not a list.
    for (const list of main.querySelectorAll<HTMLElement>("ul, ol, [role=rowgroup], [role=list], [role=table], [role=grid] > div, tbody")) {
      if (list.closest("[aria-hidden=true], [role=img]")) continue;
      const lines = [...list.children].filter((line): line is HTMLElement => line instanceof HTMLElement && !!line.className && line.className === (list.lastElementChild as HTMLElement).className);
      if (lines.length < 3 || lines.length > 200) continue;
      const heights = lines.map((line) => Math.round(line.getBoundingClientRect().height));
      if (heights.some((height) => height < 24 || height > 72)) continue;
      const usual = heights.toSorted((a, b) => a - b)[Math.floor(heights.length / 2)]!;
      const odd = heights.findIndex((height) => Math.abs(height - usual) > 3);
      if (odd >= 0) out.push(`ROW ${heights[odd]} px among ${usual} "${lines[odd]!.innerText.replace(/\s+/g, " ").slice(0, 40)}"`);
    }
    // One white button in what is seen at once.
    const whites = [...main.querySelectorAll<HTMLElement>("button[data-kind=primary], a[data-kind=primary]")].filter((element) => { const { width, top } = element.getBoundingClientRect(); return width > 20 && top < innerHeight && top >= 0 && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }); });
    if (whites.length > 1) out.push(`TWO MAIN BUTTONS ${whites.map((element) => `"${element.innerText.trim()}"`).join(", ")}`);
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`SIDEWAYS ${document.documentElement.scrollWidth - innerWidth} px`);
    return [...new Set(out)];
  }, TOKENS);
