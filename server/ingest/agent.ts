import { ownNames } from "../lib/own-names.ts";

/** What a browser says it is. */
const NAMES: Record<string, string> = ownNames({ Edg: "Edge", OPR: "Opera", SamsungBrowser: "Samsung", FxiOS: "Firefox", CriOS: "Chrome", Version: "Safari" });
/** `Chrome 159`, of the many names that a browser gives itself. */
export function browserOf(whole = "") {
  // A header can hold 16 KB, and nobody's browser has a name that long.
  const agent = whole.slice(0, 1_000);
  // Each of these says Chrome too, before its own name.
  const plain = /Edg|OPR|SamsungBrowser/.test(agent) ? agent.replace("Chrome", "") : agent;
  const [, name = "", version] = /(Edg|OPR|SamsungBrowser|Firefox|FxiOS|CriOS|Chrome|Version)\w*\/(\d+)/.exec(plain) ?? [];
  return name ? `${NAMES[name] ?? name} ${version}` : undefined;
}

/** In this order: an iPhone says that it is like Mac OS, and Android that it is Linux. */
const SYSTEMS = [[/iPhone|iPad|iPod/, "iOS"], [/Android/, "Android"], [/Windows/, "Windows"], [/CrOS/, "ChromeOS"], [/Mac OS X|Macintosh/, "macOS"], [/Linux|X11/, "Linux"]] as const;
export const systemOf = (agent = "") => SYSTEMS.find(([says]) => says.test(agent))?.[1];

/** Bots that say so. Cubot makes phones. One that hides counts as somebody, here as everywhere. */
const BOT = /(?<!cu)bot(?![a-z])|crawl|spider|slurp|headless|phantomjs|lighthouse|page ?speed|ptst\/|gtmetrix|pingdom|statuscake|site24x7|synthetics?|checkly|prerender|facebookexternalhit|meta-external|mediapartners|google-(?:inspectiontool|read-aloud|extended)|googleother|apis-google|bingpreview|yandex\w*resources|(?:chatgpt|claude|perplexity|mistralai|duckassist)-?user|bytespider|cypress/i;
export const isBot = (agent = "") => BOT.test(agent);

/** The site someone came from, by the name people know: `l.instagram.com` and `www.instagram.com` are one. */
export const siteOf = (host: string) => host.trim().toLowerCase().slice(0, 200).replace(/^(?:www\d?|m|l|lm|out)\.(?=[^.]+\.[^.]+)/, "");
