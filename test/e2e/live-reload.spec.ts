import { readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";

// Editing a template reloads pages on every fixture server, so this file runs
// in its own project, after the others, one browser after another.
const template = new URL("../fixture/src/blog/index.njk", import.meta.url);

for (const name of ["chromium", "firefox", "webkit"] as const) {
  test(`the Active candidate and its size-adjust are still applied after a live reload (${name})`, async ({ playwright, request }) => {
    const original = readFileSync(template, "utf8");
    const browser = await playwright[name].launch();
    try {
      const page = await browser.newPage();
      const serif = page.getByRole("combobox", { name: "--font-serif" });
      const size = page.getByLabel("--font-serif size-adjust %");
      await page.goto(`${servers.on}/blog/`);
      await page.getByRole("button", { name: "Add candidate" }).click();
      await serif.selectOption("InterVariable.woff2");
      await size.fill("120");
      await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);

      writeFileSync(template, `${original}\n<p id="live-reload">${name}</p>\n`);
      await expect(page.locator("#live-reload")).toHaveText(name, { timeout: 15_000 });
      await expect(page.getByRole("button", { name: "Candidate 2" })).toHaveAttribute("aria-pressed", "true");
      await expect(serif).toHaveValue("InterVariable.woff2");
      await expect(size).toHaveValue("120");
      await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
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
