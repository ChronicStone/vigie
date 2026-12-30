/** A customer in a real browser, who opens the shop and pays. */
import type { Browser } from "playwright-core";
import type { Paid } from "./facts.ts";

export async function arrive(browser: Browser, url: string, customer: string) {
  const context = await browser.newContext();
  await context.addCookies([{ name: "customer", value: customer, url }]);
  const page = await context.newPage();
  const broken: string[] = [];
  page.on("pageerror", ({ message }) => broken.push(message));
  await page.goto(url, { waitUntil: "networkidle" });
  return {
    async pay(): Promise<Paid> {
      await page.getByRole("button", { name: "Pay" }).click();
      const order = page.locator("output");
      await order.filter({ hasText: /./ }).waitFor({ timeout: 10_000 });
      if (broken.length) throw new Error(`The page broke: ${broken.join(", ")}`);
      return { order: (await order.textContent())!, customer };
    },
    /** What a page says last leaves with it. */
    leave: () => context.close({ reason: "paid" }).then(() => {}),
  };
}
