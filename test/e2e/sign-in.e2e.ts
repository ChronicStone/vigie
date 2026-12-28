/** How people get in, in a browser: the first owner, someone invited, a second factor, and the way out. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type Page } from "playwright-core";
import { totp } from "../support/sign-in.ts";
import { complaintsOf, createOwner, OWNER, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
const NOOR = { name: "Noor Haddad", email: "noor@comptoir-lune.example", password: "another-long-password" };

let vigie: Running;
let ada: Page;
let noor: Page;
let link = "";
let secret = "";

beforeAll(async () => {
  vigie = await start({ hours: 1 });
  [ada, noor] = [await vigie.open(), await vigie.open()];
}, 240_000);
afterAll(() => vigie?.stop());

const isIn = (page: Page) => page.waitForURL(({ pathname }) => pathname === "/");
const whoIs = async (page: Page) => ((await (await page.request.get("/api/session")).json()) as { actor: { name: string } | null }).actor?.name;
/** A right password is not enough here, so this does not wait for the way in. */
async function signIn(page: Page, { email, password }: { email: string; password: string }) {
  await page.goto("/login");
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Password").fill(password);
  // As people do, without the mouse.
  await page.keyboard.press("Enter");
}

/** Turns on their authenticator app, up to the recovery codes. */
async function setUp(page: Page, password: string) {
  // Its address before Settings had a menu of its own.
  await page.goto("/settings/you");
  await page.getByRole("button", { name: /^Two-factor/ }).click();
  await page.getByRole("button", { name: "Set it up" }).click();
  await page.getByRole("textbox", { name: "Password" }).fill(password);
  await page.getByRole("button", { name: "Go on" }).click();
  const said = (await page.getByTitle("To type when it cannot be scanned").textContent())!.replaceAll(" ", "");
  await page.getByLabel("6-digit code").fill(totp(said));
  return said;
}

test("a stranger is asked to sign in, and the app is never drawn first", async () => {
  const stranger = await vigie.open();
  // Kept beside the page: opening the sign-in page anew would forget it.
  await stranger.addInitScript(() => new MutationObserver(() => { if (document.querySelector("#main")) sessionStorage.setItem("drew", "the app"); }).observe(document, { childList: true, subtree: true }));
  await stranger.goto("/logs?level=error");
  await stranger.getByRole("heading").first().waitFor();
  await stranger.waitForURL(/\/login\?/);
  expect(new URL(stranger.url()).searchParams.get("next")).toBe("/logs?level=error");
  expect(await stranger.evaluate(() => sessionStorage.getItem("drew"))).toBeNull();
  await stranger.close();
});

test("only the setup code makes the first owner", async () => {
  await ada.goto("/login");
  await ada.getByRole("button", { name: "Create the account" }).click();
  // Pressing the button is what says what is missing.
  expect(await ada.getByLabel("Setup code").getAttribute("aria-invalid")).toBe("true");
  await ada.getByLabel("Setup code").fill("not-the-code");
  await ada.getByLabel("Name").fill(OWNER.name);
  await ada.getByLabel("E-mail").fill(OWNER.email);
  await ada.getByLabel("Password").fill(OWNER.password);
  await ada.getByRole("button", { name: "Create the account" }).click();
  await ada.getByText("The setup code is wrong").waitFor();
  complaintsOf(ada);
  await createOwner(ada, vigie.setupCode);
  expect(await whoIs(ada)).toBe(OWNER.name);
});

test("someone invited joins with the link, once", async () => {
  await ada.goto("/settings/people");
  await ada.getByRole("button", { name: "Invite" }).click();
  await ada.getByRole("textbox", { name: "E-mail" }).fill(NOOR.email);
  await ada.getByRole("button", { name: "Create the link" }).click();
  link = (await ada.getByText("/login?invite=").textContent())!;
  await noor.goto(link);
  await noor.getByRole("heading", { name: /^Join / }).waitFor();
  expect(await noor.getByLabel("E-mail").inputValue()).toBe(NOOR.email);
  await noor.getByLabel("Name").fill(NOOR.name);
  await noor.getByLabel("Password").fill(NOOR.password);
  await noor.getByRole("button", { name: "Join" }).click();
  await isIn(noor);
  expect(await whoIs(noor)).toBe(NOOR.name);
  const late = await vigie.open();
  await late.goto(link);
  await late.getByText("This invitation has ended").waitFor();
  await late.context().close();
});

test("a wrong password says so, a right one opens, and who signs out leaves no name behind", async () => {
  const page = await vigie.open();
  await signIn(page, { ...NOOR, password: "not-this-one-either" });
  await page.getByText("Wrong e-mail or password").waitFor();
  await signIn(page, NOOR);
  await isIn(page);
  await page.evaluate(() => {
    localStorage.setItem("vigie.found.4", JSON.stringify([{ group: "Customers", label: "Maison Verdier", kind: "person", to: "/customers/accounts/42" }]));
    localStorage.setItem("vigie-last", JSON.stringify({ "chart names revenue": ["Maison Verdier"] }));
  });
  await page.reload();
  await page.getByRole("button", { name: /account and theme$/i }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL(/\/login/);
  await page.getByLabel("Password").waitFor();
  await page.waitForFunction(() => !JSON.stringify({ ...localStorage }).includes("Verdier"), null, { timeout: 10_000 });
  await page.context().close();
});

test("with an authenticator app, the password is only half of the way", async () => {
  secret = await setUp(ada, OWNER.password);
  await ada.getByRole("button", { name: "I kept them" }).click();

  const page = await vigie.open();
  await signIn(page, OWNER);
  await page.getByLabel("6-digit code").waitFor();
  expect(await whoIs(page)).toBeUndefined();
  await page.getByLabel("6-digit code").fill("000000");
  await page.getByRole("alert").waitFor();
  await page.getByLabel("6-digit code").fill(totp(secret));
  await isIn(page);
  expect(await whoIs(page)).toBe(OWNER.name);
  await page.context().close();
});

test("an owner turns off the authenticator app of somebody who lost their phone", async () => {
  // Three codes in ten seconds is all that one address may try, and both are on this machine.
  await noor.waitForTimeout(10_000);
  await setUp(noor, NOOR.password);
  await noor.getByRole("button", { name: "I kept them" }).click();
  await ada.goto("/settings/people");
  await ada.getByRole("link", { name: NOOR.name }).click();
  await ada.getByRole("button", { name: /^Two-factor/ }).click();
  await ada.getByText("Nobody, tell them yourself").waitFor();
  await ada.getByRole("button", { name: "Turn off" }).click();
  await ada.getByText("Not sent, tell them yourself").waitFor();
  await ada.getByRole("button", { name: "Keep" }).waitFor({ state: "detached" });

  const page = await vigie.open();
  await signIn(page, NOOR);
  await isIn(page);
  await page.context().close();
});

test("someone turned off is out at once", async () => {
  await ada.goto("/settings/people");
  await ada.getByRole("button", { name: `More about ${NOOR.name}` }).click();
  await ada.getByRole("menuitem", { name: "Turn off" }).click();
  await ada.getByRole("list", { name: "People" }).getByRole("listitem").filter({ hasText: NOOR.name }).getByText("Turned off", { exact: true }).waitFor();
  await expect(whoIs(noor)).resolves.toBeUndefined();
  await noor.goto("/logs");
  await noor.waitForURL(/\/login/);
});
