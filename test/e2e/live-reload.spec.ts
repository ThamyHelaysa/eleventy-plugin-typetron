import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";

// Editing a template reloads pages on every fixture server, so this file runs
// in its own project, after the others, one browser after another.
const template = new URL("../fixture/src/blog/index.njk", import.meta.url);

for (const name of ["chromium", "firefox", "webkit"] as const) {
  test(`the Active candidate, its Selector targets and Adjustments are still applied after a live reload (${name})`, async ({ playwright, request }) => {
    const original = readFileSync(template, "utf8");
    const browser = await playwright[name].launch();
    try {
      const page = await browser.newPage();
      const serif = page.getByRole("combobox", { name: "--font-serif" });
      const size = page.getByLabel("--font-serif size-adjust %");
      const link = page.getByRole("combobox", { name: "li a", exact: true });
      const spacing = page.getByRole("spinbutton", { name: "li a letter spacing em" });
      await page.goto(`${servers.on}/blog/`);
      await page.getByRole("button", { name: "Add candidate" }).click();
      await serif.selectOption("InterVariable.woff2");
      await size.fill("120");
      await page.getByRole("textbox", { name: "Selector", exact: true }).fill("li a");
      await page.getByRole("button", { name: "Add selector" }).click();
      await link.selectOption("JetBrains Mono.ttf");
      await spacing.fill("0.5");
      await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
      await expect(page.locator("li a")).toHaveCSS("font-family", /JetBrains Mono\.ttf/);

      writeFileSync(template, `${original}\n<p id="live-reload">${name}</p>\n`);
      await expect(page.locator("#live-reload")).toHaveText(name, { timeout: 15_000 });
      await expect(page.getByRole("button", { name: "Candidate 2" })).toHaveAttribute("aria-pressed", "true");
      await expect(serif).toHaveValue("InterVariable.woff2");
      await expect(size).toHaveValue("120");
      await expect(link).toHaveValue("JetBrains Mono.ttf");
      await expect(spacing).toHaveValue("0.5");
      await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
      await expect(page.locator("li a")).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
      // The link's text is 16px.
      await expect(page.locator("li a")).toHaveCSS("letter-spacing", "8px");
    } finally {
      await browser.close();
      writeFileSync(template, original);
      // Let the dev server settle before the next browser starts.
      await expect
        .poll(async () => (await request.get(`${servers.on}/blog/`)).text(), { timeout: 15_000 })
        .not.toContain("live-reload");
    }
  });
}
