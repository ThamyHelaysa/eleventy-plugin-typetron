import { expect, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";
import { componentsReady, recordCspViolations } from "./csp.ts";

const routes = ["/", "/blog/", "/blog/first-post/"];

for (const [mode, origin] of Object.entries(servers)) {
  test.describe(`TYPETRON ${mode}`, () => {
    for (const route of routes) {
      test(`${route} loads with no CSP violation`, async ({ page }) => {
        const violations = await recordCspViolations(page);
        const errors: string[] = [];
        page.on("pageerror", (error) => errors.push(error.message));

        const response = await page.goto(origin + route);
        expect(response?.status()).toBe(200);
        await expect(page.locator("h1")).toBeVisible();
        await componentsReady(page);
        const panel = page.locator("typetron-panel");
        if (mode === "on") await expect(panel).toBeVisible();
        else await expect(panel).toHaveCount(0);

        expect(await violations()).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  });
}

// The traps the plugin has to live with. If one of these stops holding in
// some browser, the panel's design changes.
test.describe("fixture traps", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(`${servers.off}/`);
    await componentsReady(page);
  });

  test("the CSP is enforced: an inline <style> is blocked", async ({ page }) => {
    const violations = await recordCspViolations(page);
    await page.reload();
    await componentsReady(page);
    const color = await page.evaluate(async () => {
      const style = document.createElement("style");
      style.textContent = "h1 { color: rgb(255, 0, 0); }";
      document.head.append(style);
      await new Promise((resolve) => setTimeout(resolve, 50));
      return getComputedStyle(document.querySelector("h1")!).color;
    });
    expect(color).not.toBe("rgb(255, 0, 0)");
    expect((await violations()).some((line) => line.startsWith("style-src"))).toBe(true);
  });

  test("an unlayered constructed sheet beats the token layer but not a layered !important", async ({ page }) => {
    const families = await page.evaluate(() => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(`
        :root { --font-serif: "Probe Serif", serif; }
        .meta { font-family: "Probe Meta", monospace !important; }
      `);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      const card = document.querySelector("fixture-card")!.shadowRoot!;
      return {
        h1: getComputedStyle(document.querySelector("h1")!).fontFamily,
        shadowH3: getComputedStyle(card.querySelector("h3")!).fontFamily,
        meta: getComputedStyle(document.querySelector(".meta")!).fontFamily,
      };
    });
    expect(families.h1).toContain("Probe Serif");
    expect(families.shadowH3).toContain("Probe Serif");
    expect(families.meta).toContain("Fixture Locked");
  });

  test("inline !important wins over the layered !important", async ({ page }) => {
    const meta = await page.evaluate(() => {
      const element = document.querySelector<HTMLElement>(".meta")!;
      element.style.setProperty("font-family", '"Probe Inline", monospace', "important");
      return getComputedStyle(element).fontFamily;
    });
    expect(meta).toContain("Probe Inline");
  });

  test("a closed shadow root is out of reach", async ({ page }) => {
    const sealed = await page.evaluate(() => {
      const element = document.querySelector<HTMLElement>("fixture-sealed")!;
      return { rendered: element.dataset.ready === "true", shadowRoot: element.shadowRoot };
    });
    expect(sealed).toEqual({ rendered: true, shadowRoot: null });
  });
});
