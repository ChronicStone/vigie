/** The browser of the suites: Chrome, or the engine of Safari or Firefox with BROWSER=webkit or BROWSER=firefox (`bunx playwright-core install webkit firefox`). */
import { type Browser, chromium, firefox, webkit } from "playwright-core";

export const ENGINE = (process.env.BROWSER ?? "chrome") as "chrome" | "webkit" | "firefox";
export const launch = (): Promise<Browser> => (ENGINE === "webkit" ? webkit.launch() : ENGINE === "firefox" ? firefox.launch() : chromium.launch({ channel: "chrome" }));
