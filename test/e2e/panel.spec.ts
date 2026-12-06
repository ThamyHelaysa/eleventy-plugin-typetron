import { expect, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";
import { componentsReady, recordCspViolations } from "./csp.ts";

const tokens = ["--font-sans", "--font-serif", "--font-mono"];

test("lists the Folder fonts from the font list route on each Token target", async ({ page, request }) => {
  const fonts = await (await request.get(`${servers.on}/__typetron/fonts.json`)).json();
  await page.goto(`${servers.on}/`);
  for (const token of tokens) {
    await expect(page.getByLabel(token).locator("option")).toHaveText(["Site font", ...fonts]);
  }
});

test("offers a Token target only when the site gives it a value", async ({ page }) => {
  // As if the site didn't define --font-serif.
  await page.addInitScript(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(":root { --font-serif: initial; }");
    document.adoptedStyleSheets = [sheet];
  });
  await page.goto(`${servers.on}/`);
  await expect(page.getByLabel("--font-sans")).toBeVisible();
  await expect(page.getByLabel("--font-mono")).toBeVisible();
  await expect(page.getByLabel("--font-serif")).toHaveCount(0);
});

test("an Assignment on a Token target changes elements using that token, in shadow roots too", async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await page.getByLabel("--font-serif").selectOption("InterVariable.woff2");
  await page.getByLabel("--font-mono").selectOption("JetBrains Mono.ttf");

  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /InterVariable\.woff2/);
  // The fixture's --font-sans points at --font-mono, so body text follows it.
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("fixture-card p")).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length))
    .toBe(2);

  // ADR-0004: a constructed sheet on the document. The fixture's CSP would
  // report any <style>; an inline style on <html> it would not.
  const tokenRules = await page.evaluate(() =>
    document.adoptedStyleSheets.flatMap((sheet) => [...sheet.cssRules].map((rule) => rule.cssText)).join(),
  );
  expect(tokenRules).toContain("--font-serif");
  await expect(page.locator("html")).not.toHaveAttribute("style");
  expect(await violations()).toEqual([]);
});

test("an Assignment is still applied after navigating to another page and after a reload", async ({ page }) => {
  const violations = await recordCspViolations(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${servers.on}/`);
  await page.getByLabel("--font-serif").selectOption("InterVariable.woff2");

  await page.getByRole("link", { name: "Blog" }).click();
  await page.getByRole("link", { name: "First post" }).click();
  await componentsReady(page);
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.getByLabel("--font-serif")).toHaveValue("InterVariable.woff2");
  expect(await violations()).toEqual([]);

  await page.reload();
  await componentsReady(page);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.getByLabel("--font-serif")).toHaveValue("InterVariable.woff2");
  expect(await violations()).toEqual([]);
  expect(errors).toEqual([]);
});

test("an Assignment whose Folder font is no longer listed is shown as missing, skipped and kept", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await page.getByLabel("--font-serif").selectOption("InterVariable.woff2");
  await page.getByLabel("--font-mono").selectOption("JetBrains Mono.ttf");

  // The folder no longer has InterVariable.woff2.
  const fontList = "**/__typetron/fonts.json";
  await page.route(fontList, async (route) => {
    const fonts: string[] = await (await route.fetch()).json();
    await route.fulfill({ json: fonts.filter((font) => font !== "InterVariable.woff2") });
  });
  await page.reload();
  await expect(page.getByLabel("--font-serif").locator("option:checked")).toHaveText(
    "InterVariable.woff2 (missing)",
  );
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  // A change on another Target saves the state again.
  await page.getByLabel("--font-mono").selectOption("League Gothic.otf");

  // With the font back in the folder, the Assignment applies again.
  await page.unroute(fontList);
  await page.reload();
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /League Gothic\.otf/);
});

test("Clear removes all saved state and the page goes back to Site fonts", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await page.getByLabel("--font-serif").selectOption("InterVariable.woff2");
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  await expect(page.getByLabel("--font-serif")).toHaveValue("");
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test("every Panel control can be reached and used from the keyboard", async ({ page, browserName }) => {
  // WebKit, like Safari, only tabs to buttons and links with Alt.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.goto(`${servers.on}/`);
  const [sans, serif, mono] = tokens.map((token) => page.getByLabel(token));
  const clear = page.getByRole("button", { name: "Clear" });
  const bodyText = page.locator("main > p").first();
  await expect(sans!).toBeVisible();

  // The Panel comes after the site's own controls.
  for (let presses = 0; presses < 10 && !(await sans!.evaluate((el) => el.matches(":focus"))); presses++) {
    await page.keyboard.press(tab);
  }
  await expect(sans!).toBeFocused();
  await page.keyboard.type("J");
  await expect(bodyText).toHaveCSS("font-family", /JetBrains Mono\.ttf/);

  for (const control of [serif!, mono!, clear]) {
    await page.keyboard.press(tab);
    await expect(control).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(bodyText).toHaveCSS("font-family", /Fixture Mono/);
  await expect(clear).toBeFocused();
});
