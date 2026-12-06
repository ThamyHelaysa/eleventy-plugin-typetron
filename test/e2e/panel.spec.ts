import { expect, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";

const tokens = ["--font-sans", "--font-serif", "--font-mono"];

test("lists the Folder fonts from the font list route on each Token target", async ({ page, request }) => {
  const fonts = await (await request.get(`${servers.on}/__typetron/fonts.json`)).json();
  await page.goto(`${servers.on}/`);
  for (const token of tokens) {
    await expect(page.getByLabel(token).locator("option")).toHaveText(["Site font", ...fonts]);
  }
});
