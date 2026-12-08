import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";
import { exportCss } from "../../src/panel/export.ts";
import type { Candidate } from "../../src/panel/panel.ts";
import { componentsReady, recordCspViolations } from "./csp.ts";

const tokens = ["--font-sans", "--font-serif", "--font-mono"];

test("lists the Folder fonts from the font list route on each Token target", async ({ page, request }) => {
  const fonts = await (await request.get(`${servers.on}/__typetron/fonts.json`)).json();
  await page.goto(`${servers.on}/`);
  for (const token of tokens) {
    await expect(page.getByRole("combobox", { name: token }).locator("option")).toHaveText(["Site font", ...fonts]);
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
  await expect(page.getByRole("combobox", { name: "--font-sans" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "--font-mono" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveCount(0);
});

test("an Assignment on a Token target changes elements using that token, in shadow roots too", async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("JetBrains Mono.ttf");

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

/** Adds a Selector target by typing it into the Panel. */
async function addSelector(page: Page, selector: string): Promise<void> {
  await page.getByRole("textbox", { name: "Selector", exact: true }).fill(selector);
  await page.getByRole("button", { name: "Add selector" }).click();
}

test("an Assignment on a Selector target changes matching elements, in open shadow roots too", async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await addSelector(page, "p");
  await page.getByRole("combobox", { name: "p", exact: true }).selectOption("League Gothic.otf");

  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("fixture-card p")).toHaveCSS("font-family", /League Gothic\.otf/);
  // What the selector doesn't match keeps the site's font.
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /Fixture Serif/);
  await expect(page.locator("html")).not.toHaveAttribute("style");
  expect(await violations()).toEqual([]);
});

test("components added after load get the Selector rule too", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await addSelector(page, "p");
  await page.getByRole("combobox", { name: "p", exact: true }).selectOption("League Gothic.otf");
  await page.evaluate(async () => {
    const card = document.createElement("fixture-card");
    card.id = "later";
    document.querySelector("main")!.append(card, document.createElement("late-card"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Defining it upgrades the late-card already in the page, which attaches
    // its shadow root without any DOM mutation.
    customElements.define(
      "late-card",
      class extends HTMLElement {
        connectedCallback() {
          const text = document.createElement("p");
          text.textContent = "Defined after load.";
          this.attachShadow({ mode: "open" }).append(text);
        }
      },
    );
  });
  await expect(page.locator("#later p")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("late-card p")).toHaveCSS("font-family", /League Gothic\.otf/);
});

test("a Selector target wins over the site's layered !important inline, and lets go when it stops applying", async ({ page }) => {
  const meta = page.locator("main .meta");
  const inline = () => meta.evaluate((element: HTMLElement) => element.style.cssText);
  await page.goto(`${servers.on}/`);
  // The site's own inline value, which its layered !important beats.
  await meta.evaluate((element: HTMLElement) => element.style.setProperty("font-family", '"Site Inline"'));
  const siteInline = await inline();
  await addSelector(page, ".meta");
  const font = page.getByRole("combobox", { name: ".meta", exact: true });
  await font.selectOption("League Gothic.otf");
  await expect(meta).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(meta).toHaveAttribute("style", /font-family: .*League Gothic\.otf.* !important/);
  await font.selectOption("JetBrains Mono.ttf");
  await expect(meta).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  // The Assignment's other declarations go inline with its family.
  await page.getByRole("spinbutton", { name: ".meta weight" }).fill("700");
  await expect(meta).toHaveAttribute("style", /font-weight: 700 !important/);

  await page.getByRole("button", { name: "Site fonts" }).click();
  await expect(meta).toHaveCSS("font-family", /Fixture Locked/);
  expect(await inline()).toEqual(siteInline);
  await page.getByRole("button", { name: "Candidate 1" }).click();
  await expect(meta).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await font.selectOption("Site font");
  await expect(meta).toHaveCSS("font-family", /Fixture Locked/);
  expect(await inline()).toEqual(siteInline);
});

test("weight, line height and letter spacing change a Selector target, and weight reaches in-between values", async ({ page }) => {
  const h1 = page.locator("h1");
  const weight = page.getByRole("spinbutton", { name: "h1 weight" });
  const lineHeight = page.getByRole("spinbutton", { name: "h1 line height" });
  const letterSpacing = page.getByRole("spinbutton", { name: "h1 letter spacing em" });
  await page.goto(`${servers.on}/`);
  await addSelector(page, "h1");
  for (const field of [weight, lineHeight, letterSpacing]) await expect(field).toBeDisabled();
  await page.getByRole("combobox", { name: "h1", exact: true }).selectOption("InterVariable.woff2");
  await expect(weight).toHaveAttribute("min", "1");
  await expect(weight).toHaveAttribute("max", "1000");

  // The fixture's h1 is 32px.
  await lineHeight.fill("2");
  await letterSpacing.fill("0.25");
  await expect(h1).toHaveCSS("line-height", "64px");
  await expect(h1).toHaveCSS("letter-spacing", "8px");

  const widthAt = async (value: string) => {
    await weight.fill(value);
    await expect(h1).toHaveCSS("font-weight", value);
    await expect
      .poll(() => page.evaluate(() => [...document.fonts].every((face) => face.status === "loaded")))
      .toBe(true);
    return textWidth(h1);
  };
  // 700, not 500: Chromium on Linux rounds each glyph's advance to whole
  // pixels, so 450 and 500 can measure the same.
  const [at400, at450, at700] = [await widthAt("400"), await widthAt("450"), await widthAt("700")];
  expect(at450).toBeGreaterThan(at400);
  expect(at450).toBeLessThan(at700);
});

test("a Selector target can be removed, and its elements go back to the site's font", async ({ page }) => {
  const meta = page.locator("main .meta");
  await page.goto(`${servers.on}/`);
  await addSelector(page, ".meta");
  await addSelector(page, "h1");
  await page.getByRole("combobox", { name: ".meta", exact: true }).selectOption("League Gothic.otf");
  await page.getByRole("combobox", { name: "h1", exact: true }).selectOption("League Gothic.otf");
  await expect(meta).toHaveCSS("font-family", /League Gothic\.otf/);

  await page.getByRole("button", { name: "Remove .meta" }).click();
  await expect(page.getByRole("combobox", { name: ".meta", exact: true })).toHaveCount(0);
  await expect(meta).toHaveCSS("font-family", /Fixture Locked/);
  await expect(meta).not.toHaveAttribute("style");
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  // Added again, it starts over with no font.
  await addSelector(page, ".meta");
  await expect(page.getByRole("combobox", { name: ".meta", exact: true })).toHaveValue("");
});

test("Selector targets and their Adjustments belong to the Candidate and survive navigation and reload", async ({ page }) => {
  const meta = page.locator("main .meta");
  const metaFont = page.getByRole("combobox", { name: ".meta", exact: true });
  const adjustments = { weight: "450", "line height": "2", "letter spacing em": "0.25" };
  await page.goto(`${servers.on}/`);
  await addSelector(page, ".meta");
  await metaFont.selectOption("InterVariable.woff2");
  for (const [label, value] of Object.entries(adjustments)) {
    await page.getByRole("spinbutton", { name: `.meta ${label}` }).fill(value);
  }
  // Kept even before it has a font.
  await addSelector(page, "button, input");
  await page.getByRole("button", { name: "Add candidate" }).click();
  await expect(metaFont).toHaveCount(0);
  await page.getByRole("button", { name: "Candidate 1" }).click();

  const stillThere = async () => {
    await expect(metaFont).toHaveValue("InterVariable.woff2");
    for (const [label, value] of Object.entries(adjustments)) {
      await expect(page.getByRole("spinbutton", { name: `.meta ${label}` })).toHaveValue(value);
    }
    await expect(page.getByRole("combobox", { name: "button, input", exact: true })).toHaveValue("");
    // .meta text is 16px.
    await expect(meta).toHaveCSS("font-family", /InterVariable\.woff2/);
    await expect(meta).toHaveCSS("font-weight", "450");
    await expect(meta).toHaveCSS("line-height", "32px");
    await expect(meta).toHaveCSS("letter-spacing", "4px");
  };
  await page.getByRole("link", { name: "Blog" }).click();
  await page.getByRole("link", { name: "First post" }).click();
  await stillThere();
  await page.reload();
  await stillThere();
});

test("state saved before Selector targets existed still loads", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await page.evaluate(() => {
    const assignment = { target: { token: "--font-serif" }, font: { folder: "InterVariable.woff2" }, sizeAdjust: 120 };
    const candidates = [
      { name: "Site fonts", assignments: [] },
      { name: "Candidate 1", assignments: [assignment] },
    ];
    localStorage.setItem("typetron", JSON.stringify({ candidates, active: 1 }));
  });
  await page.reload();
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await addSelector(page, ".meta");
  await page.getByRole("combobox", { name: ".meta", exact: true }).selectOption("League Gothic.otf");
  await expect(page.locator("main .meta")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
});

test("an invalid selector is reported in the Panel, which keeps working", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${servers.on}/`);
  const field = page.getByRole("textbox", { name: "Selector", exact: true });
  // Not selectors, or text that would break out of its rule in a sheet.
  for (const invalid of ["p:has(", "", "a { color: red", "a /*", "@media"]) {
    await addSelector(page, invalid);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(`"${invalid}" is not a valid selector.`);
    await expect(page.getByRole("alert")).toHaveText(`"${invalid}" is not a valid selector.`);
  }
  await expect(page.getByRole("combobox")).toHaveCount(3);

  await addSelector(page, "h1");
  await expect(field).not.toHaveAttribute("aria-invalid");
  await page.getByRole("combobox", { name: "h1", exact: true }).selectOption("League Gothic.otf");
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  expect(errors).toEqual([]);
});

/** Runs a Scan from the Panel and returns the Groups it lists, by family. */
async function scan(page: Page): Promise<string[]> {
  await page.getByRole("button", { name: "Scan page" }).click();
  const groups = await page.getByRole("group", { name: "Groups" }).getByRole("button").allTextContents();
  return groups.map((group) => group.replace(/^Add /, ""));
}

// Patterns for the fixture's families as the site ships them: Chromium quotes
// names with spaces, Firefox and WebKit don't.
const serifFamily = '"?Fixture Serif"?, Georgia, serif';
const lockedFamily = '"?Fixture Locked"?, monospace';

test("the Scan lists the page's Groups by family, inside open shadow roots too", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  // A family only an open shadow root uses.
  await page.evaluate(() => {
    const text = document.createElement("p");
    text.textContent = "Only in a shadow root.";
    text.style.fontFamily = '"Shadow Only"';
    const host = document.createElement("div");
    host.attachShadow({ mode: "open" }).append(text);
    document.querySelector("main")!.append(host);
  });
  const groups = await scan(page);
  expect(groups.map((group) => group.replaceAll('"', ""))).toEqual(
    expect.arrayContaining([
      "Fixture Mono, ui-monospace, monospace",
      "Fixture Serif, Georgia, serif",
      "Fixture Locked, monospace",
      "Shadow Only",
    ]),
  );
  // Never the Panel's own.
  expect(groups).not.toContain("system-ui, sans-serif");
  expect(new Set(groups).size).toBe(groups.length);
});

/** Adds the Group of a family (a pattern) found by a Scan as a Group target. */
async function addGroup(page: Page, family: string): Promise<void> {
  await page.getByRole("group", { name: "Groups" }).getByRole("button", { name: new RegExp(`^Add ${family}$`) }).click();
}

/** A Group target's font list. */
function groupFont(page: Page, family: string): Locator {
  return page.getByRole("combobox", { name: new RegExp(`^${family}$`) });
}

test("the Scan measures Site fonts, not the Active candidate", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  const siteGroups = await scan(page);
  // Tokens, a Selector target forced inline, and a Group target.
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("JetBrains Mono.ttf");
  await addSelector(page, ".meta");
  await page.getByRole("combobox", { name: ".meta", exact: true }).selectOption("League Gothic.otf");
  await addGroup(page, serifFamily);
  await groupFont(page, serifFamily).selectOption("League Gothic.otf");
  await expect(page.locator("main .meta")).toHaveAttribute("style", /League Gothic\.otf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);

  expect(await scan(page)).toEqual(siteGroups);
  // And the page keeps the Candidate.
  await expect(page.locator("main .meta")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
});

test("an Assignment on a Group target changes every element of that Group, in open shadow roots too", async ({ page }) => {
  const violations = await recordCspViolations(page);
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await scan(page);
  await addGroup(page, serifFamily);
  await groupFont(page, serifFamily).selectOption("League Gothic.otf");

  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /League Gothic\.otf/);
  // Other Groups keep the site's font.
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /Fixture Mono/);
  await expect(page.locator("fixture-card p")).toHaveCSS("font-family", /Fixture Mono/);
  // A Selector target wins over a Group target where both match.
  await addSelector(page, "h1");
  await page.getByRole("combobox", { name: "h1", exact: true }).selectOption("JetBrains Mono.ttf");
  await expect(page.locator("h1")).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("html")).not.toHaveAttribute("style");
  expect(await violations()).toEqual([]);
});

test("weight, line height and letter spacing change a Group target, inline !important where a layered one beats it", async ({ page }) => {
  const meta = page.locator("main .meta");
  const span = page.locator("main .meta span");
  await page.goto(`${servers.on}/`);
  await scan(page);
  await addGroup(page, lockedFamily);
  const adjustment = (label: string) => page.getByRole("spinbutton", { name: new RegExp(`^${lockedFamily} ${label}$`) });
  await expect(adjustment("weight")).toBeDisabled();
  await groupFont(page, lockedFamily).selectOption("InterVariable.woff2");
  await expect(meta).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(meta).toHaveAttribute("style", /font-family: .*InterVariable\.woff2.* !important/);
  // The span inherits .meta's family, so it's in the Group too.
  await expect(span).toHaveCSS("font-family", /InterVariable\.woff2/);

  await adjustment("weight").fill("700");
  await adjustment("line height").fill("2");
  await adjustment("letter spacing em").fill("0.25");
  // .meta text is 16px.
  for (const element of [meta, span]) {
    await expect(element).toHaveCSS("font-weight", "700");
    await expect(element).toHaveCSS("line-height", "32px");
    await expect(element).toHaveCSS("letter-spacing", "4px");
  }
  await expect(meta).toHaveAttribute("style", /font-weight: 700 !important/);

  await page.getByRole("button", { name: "Site fonts" }).click();
  await expect(meta).toHaveCSS("font-family", /Fixture Locked/);
  await expect(meta).not.toHaveAttribute("style");
});

test("tags and classes found by the Scan become Selector targets in one action", async ({ page }) => {
  const suggested = page.getByRole("group", { name: "Suggested selectors" });
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await page.evaluate(() => document.querySelector("h1")!.classList.add("md:title"));
  await scan(page);
  await expect(suggested.getByRole("button", { name: "Add .meta", exact: true })).toBeVisible();
  // Not the page's scripts.
  await expect(suggested.getByRole("button", { name: "Add script", exact: true })).toHaveCount(0);

  // h3 is only inside the fixture card's shadow root; the class needs escaping.
  for (const selector of ["h3", ".md\\:title"]) {
    await suggested.getByRole("button", { name: `Add ${selector}`, exact: true }).click();
    await page.getByRole("combobox", { name: selector, exact: true }).selectOption("League Gothic.otf");
  }
  await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /League Gothic\.otf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
});

test("a Group target applies to that family's elements on other pages, after a reload and when added after load", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await scan(page);
  await addGroup(page, serifFamily);
  await groupFont(page, serifFamily).selectOption("League Gothic.otf");
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);

  await page.getByRole("link", { name: "Blog" }).click();
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  await page.getByRole("link", { name: "First post" }).click();
  await page.reload();
  await componentsReady(page);
  await expect(groupFont(page, serifFamily)).toHaveValue("League Gothic.otf");
  for (const heading of ["h1", "main h2", "fixture-card h3"]) {
    await expect(page.locator(heading)).toHaveCSS("font-family", /League Gothic\.otf/);
  }
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /Fixture Mono/);

  // A heading and a component added after load, and a component whose shadow
  // root appears when it's defined later.
  await page.evaluate(async () => {
    const heading = document.createElement("h2");
    heading.id = "later-heading";
    heading.textContent = "Added later";
    const card = document.createElement("fixture-card");
    card.id = "later-card";
    document.querySelector("main")!.append(heading, card, document.createElement("late-heading"));
    await new Promise((resolve) => setTimeout(resolve, 50));
    customElements.define(
      "late-heading",
      class extends HTMLElement {
        connectedCallback() {
          const text = document.createElement("h3");
          text.textContent = "Defined after load.";
          text.style.fontFamily = "var(--font-serif)";
          this.attachShadow({ mode: "open" }).append(text);
        }
      },
    );
  });
  for (const heading of ["#later-heading", "#later-card h3", "late-heading h3"]) {
    await expect(page.locator(heading)).toHaveCSS("font-family", /League Gothic\.otf/);
  }
  await expect(page.locator("#later-card p")).toHaveCSS("font-family", /Fixture Mono/);
});

test("Candidates, the Active candidate and size-adjust survive navigation and reload", async ({ page }) => {
  const violations = await recordCspViolations(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${servers.on}/`);
  await twoCandidates(page);
  await page.getByLabel("Name", { exact: true }).fill("Pairing");
  await page.getByLabel("--font-serif size-adjust %").fill("120");

  const stillThere = async () => {
    await componentsReady(page);
    const candidates = page.getByRole("group", { name: "Candidates" }).getByRole("button");
    await expect(candidates).toHaveText(["Site fonts", "Candidate 1", "Pairing"]);
    await expect(page.getByRole("button", { name: "Pairing" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
    await expect(page.locator("fixture-card h3")).toHaveCSS("font-family", /League Gothic\.otf/);
    await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveValue("League Gothic.otf");
    await expect(page.getByLabel("--font-serif size-adjust %")).toHaveValue("120");
    expect(await page.evaluate(() => [...document.fonts].map((face) => face.sizeAdjust))).toEqual(["120%"]);
    expect(await violations()).toEqual([]);
  };
  await page.getByRole("link", { name: "Blog" }).click();
  await page.getByRole("link", { name: "First post" }).click();
  await stillThere();
  await page.reload();
  await stillThere();
  expect(errors).toEqual([]);
});

test("an Assignment whose Folder font is no longer listed is shown as missing, skipped and kept", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("JetBrains Mono.ttf");

  // The folder no longer has InterVariable.woff2.
  const fontList = "**/__typetron/fonts.json";
  await page.route(fontList, async (route) => {
    const fonts: string[] = await (await route.fetch()).json();
    await route.fulfill({ json: fonts.filter((font) => font !== "InterVariable.woff2") });
  });
  await page.reload();
  await expect(page.getByRole("combobox", { name: "--font-serif" }).locator("option:checked")).toHaveText(
    "InterVariable.woff2 (missing)",
  );
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  // A change on another Target saves the state again.
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("League Gothic.otf");

  // With the font back in the folder, the Assignment applies again.
  await page.unroute(fontList);
  await page.reload();
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /League Gothic\.otf/);
});

// Real font bytes under a name the folder doesn't have, so they can't have
// come from the folder route.
const droppedGothic = {
  name: "Dropped Gothic.otf",
  mimeType: "font/otf",
  buffer: readFileSync(new URL("../fixture/fonts/League Gothic.otf", import.meta.url)),
};

/** Drops these files onto the Panel, as dragging them in from the desktop would. */
async function dropFiles(page: Page, files: { name: string; buffer: Buffer }[]): Promise<void> {
  await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
  const dataTransfer = await page.evaluateHandle((files) => {
    const transfer = new DataTransfer();
    for (const { name, base64 } of files) {
      transfer.items.add(new File([Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))], name));
    }
    return transfer;
  }, files.map(({ name, buffer }) => ({ name, base64: buffer.toString("base64") })));
  const panel = page.locator("typetron-panel");
  for (const type of ["dragenter", "dragover", "drop"]) await panel.dispatchEvent(type, { dataTransfer });
}

/** Records the URLs the page requests for fonts other than through fonts.json: the folder route, blob: and data:. */
function recordFontRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on("request", (request) => {
    if (/__typetron\/fonts\/|^blob:|^data:/.test(request.url())) urls.push(request.url());
  });
  return urls;
}

test("a font file dropped onto the Panel is listed as a Dropped font and an Assignment with it changes the page", async ({ page }) => {
  const violations = await recordCspViolations(page);
  const fontRequests = recordFontRequests(page);
  await page.goto(`${servers.on}/`);
  await dropFiles(page, [droppedGothic]);
  for (const token of tokens) {
    await expect(page.getByRole("combobox", { name: token }).locator("option").last()).toHaveText("Dropped Gothic.otf (dropped)");
  }
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("Dropped Gothic.otf (dropped)");

  await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length))
    .toBe(1);
  // ADR-0005: the bytes load as they are, with no URL the CSP would block.
  expect(fontRequests).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("a TYPETRON folder that can't be read is reported in the Panel, which keeps working with Dropped fonts", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  // What the dev server answers when the folder isn't there.
  const missing = "The TYPETRON folder /Users/me/Downlods/fonts doesn't exist. Is the path misspelled?";
  await page.route("**/__typetron/fonts.json", (route) => route.fulfill({ status: 500, body: missing }));
  const problem = page.locator("typetron-panel").getByRole("alert").filter({ hasText: "TYPETRON" });
  await page.goto(`${servers.on}/`);
  await expect(problem).toHaveText(missing);
  const serif = page.getByRole("combobox", { name: "--font-serif" });
  await expect(serif.locator("option")).toHaveText(["Site font"]);

  await dropFiles(page, [droppedGothic]);
  await serif.selectOption("Dropped Gothic.otf (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);
  // A drop's own report doesn't take it away.
  await expect(problem).toHaveText(missing);
  expect(errors).toEqual([]);
});

test("a font file picked with the Panel's file picker is listed as a Dropped font too", async ({ page }) => {
  const picker = page.getByLabel("Add font files");
  await page.goto(`${servers.on}/`);
  await expect(picker).toHaveAttribute("accept", ".woff2,.woff,.ttf,.otf");
  await picker.setInputFiles([droppedGothic]);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("Dropped Gothic.otf (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);
});

test("a file that isn't a font file, or doesn't load as one, is reported and not kept", async ({ page }) => {
  const notes = { name: "Notes.txt", mimeType: "text/plain", buffer: Buffer.from("Not a font.") };
  const broken = { name: "Broken.otf", mimeType: "font/otf", buffer: Buffer.from("Not a font either.") };
  const report = page.locator("typetron-panel").getByRole("alert");
  const options = page.getByRole("combobox", { name: "--font-serif" }).locator("option");
  const keptOnlyTheFont = async () => {
    await expect(options.last()).toHaveText("Dropped Gothic.otf (dropped)");
    await expect(options.filter({ hasText: /Notes|Broken/ })).toHaveCount(0);
  };
  await page.goto(`${servers.on}/`);
  await dropFiles(page, [notes, broken, droppedGothic]);
  await expect(report).toContainText("Notes.txt");
  await expect(report).toContainText("Broken.otf");
  await keptOnlyTheFont();
  await page.reload();
  await keptOnlyTheFont();

  await page.getByLabel("Add font files").setInputFiles([broken]);
  await expect(report).toContainText("Broken.otf");
  await keptOnlyTheFont();
  // A font that loads takes the report away.
  await page.getByLabel("Add font files").setInputFiles([droppedGothic]);
  await expect(report).toHaveCount(0);
});

test("a Dropped font is known by its file name: the same name replaces it, and a Folder font's name stays the Folder font's", async ({ page, request }) => {
  const fonts = await (await request.get(`${servers.on}/__typetron/fonts.json`)).json();
  const fontFile = (name: string) => readFileSync(new URL(`../fixture/fonts/${name}`, import.meta.url));
  const [serif, mono] = ["--font-serif", "--font-mono"].map((token) => page.getByRole("combobox", { name: token }));
  // The fixture's --font-sans points at --font-mono, so body text follows it.
  const bodyText = page.locator("main > p").first();
  await page.goto(`${servers.on}/`);
  // What body text measures in each font, from the folder.
  const widthIn = async (font: string) => {
    await mono!.selectOption(font);
    // The previous font's face stays until this one has loaded.
    await expect
      .poll(() => page.evaluate(() => [...document.fonts].map((face) => face.status === "loaded" && face.family)))
      .toEqual([expect.stringContaining(font)]);
    return textWidth(bodyText);
  };
  const [gothicWidth, jetBrainsWidth] = [await widthIn("League Gothic.otf"), await widthIn("JetBrains Mono.ttf")];

  await dropFiles(page, [{ name: "InterVariable.woff2", buffer: fontFile("League Gothic.otf") }]);
  await expect(mono!.locator("option")).toHaveText(["Site font", ...fonts, "InterVariable.woff2 (dropped)"]);
  await serif!.selectOption("InterVariable.woff2");
  await mono!.selectOption("InterVariable.woff2 (dropped)");
  await expect.poll(() => textWidth(bodyText)).toBeCloseTo(gothicWidth, 0);

  await dropFiles(page, [{ name: "InterVariable.woff2", buffer: fontFile("JetBrains Mono.ttf") }]);
  await expect(mono!.locator("option")).toHaveText(["Site font", ...fonts, "InterVariable.woff2 (dropped)"]);
  await expect.poll(() => textWidth(bodyText)).toBeCloseTo(jetBrainsWidth, 0);
  await page.reload();
  await expect(serif!).toHaveValue("InterVariable.woff2");
  await expect(mono!).toHaveValue("InterVariable.woff2 (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect.poll(() => textWidth(bodyText)).toBeCloseTo(jetBrainsWidth, 0);
});

test("an Assignment whose Dropped font is gone is shown as missing, skipped and kept", async ({ page }) => {
  const serif = page.getByRole("combobox", { name: "--font-serif" });
  const mono = page.getByRole("combobox", { name: "--font-mono" });
  await page.goto(`${servers.on}/`);
  await dropFiles(page, [droppedGothic]);
  await serif.selectOption("Dropped Gothic.otf (dropped)");
  await mono.selectOption("JetBrains Mono.ttf");

  // As if the browser had evicted the bytes. Deleted from a page of the same
  // origin without the Panel, which would hold the database open.
  await page.goto(`${servers.on}/assets/site.css`);
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      await new Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(name!);
        request.onsuccess = resolve;
        request.onerror = reject;
      });
    }
  });
  await page.goto(`${servers.on}/`);
  await expect(serif.locator("option:checked")).toHaveText("Dropped Gothic.otf (dropped) (missing)");
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  // A change on another Target saves the state again.
  await mono.selectOption("League Gothic.otf");

  // With the font dropped again, the Assignment applies again.
  await dropFiles(page, [droppedGothic]);
  await expect(serif).toHaveValue("Dropped Gothic.otf (dropped)");
  await expect(serif.locator("option:checked")).toHaveText("Dropped Gothic.otf (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);
});

test("a Dropped font and its Assignment survive navigation and reload", async ({ page }) => {
  const violations = await recordCspViolations(page);
  const fontRequests = recordFontRequests(page);
  await page.goto(`${servers.on}/`);
  await dropFiles(page, [droppedGothic]);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("Dropped Gothic.otf (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);

  const stillThere = async () => {
    await expect(page.getByRole("combobox", { name: "--font-mono" }).locator("option").last()).toHaveText("Dropped Gothic.otf (dropped)");
    await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveValue("Dropped Gothic.otf (dropped)");
    await expect(page.locator("h1")).toHaveCSS("font-family", /Dropped Gothic\.otf/);
    await expect
      .poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length))
      .toBe(1);
  };
  await page.getByRole("link", { name: "Blog" }).click();
  await stillThere();
  await page.reload();
  await stillThere();
  expect(fontRequests).toEqual([]);
  expect(await violations()).toEqual([]);
});

test("clicking a Candidate makes it the Active candidate and the page follows", async ({ page }) => {
  const candidate = (name: string) => page.getByRole("button", { name, exact: true });
  const h1 = page.locator("h1");
  await page.goto(`${servers.on}/`);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("button", { name: "Add candidate" }).click();
  await expect(candidate("Candidate 2")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveValue("");
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("League Gothic.otf");
  await expect(h1).toHaveCSS("font-family", /League Gothic\.otf/);

  await candidate("Candidate 1").click();
  await expect(candidate("Candidate 1")).toHaveAttribute("aria-pressed", "true");
  await expect(candidate("Candidate 2")).toHaveAttribute("aria-pressed", "false");
  await expect(h1).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveValue("InterVariable.woff2");
  await candidate("Site fonts").click();
  await expect(h1).toHaveCSS("font-family", /Fixture Serif/);
  await candidate("Candidate 2").click();
  await expect(h1).toHaveCSS("font-family", /League Gothic\.otf/);
});

test("Candidates can be added, renamed and removed; Site fonts stays first and empty", async ({ page }) => {
  const candidate = (name: string) => page.getByRole("button", { name, exact: true });
  const candidates = page.getByRole("group", { name: "Candidates" }).getByRole("button");
  const add = page.getByRole("button", { name: "Add candidate" });
  const remove = page.getByRole("button", { name: "Remove candidate" });
  const name = page.getByLabel("Name", { exact: true });
  await page.goto(`${servers.on}/`);
  for (let added = 0; added < 3; added++) await add.click();
  await expect(candidates).toHaveText(["Site fonts", "Candidate 1", "Candidate 2", "Candidate 3", "Candidate 4"]);

  await expect(name).toBeFocused();
  await name.fill("Pairing");
  await expect(candidate("Pairing")).toHaveAttribute("aria-pressed", "true");
  await candidate("Candidate 2").click();
  await remove.click();
  await expect(candidates).toHaveText(["Site fonts", "Candidate 1", "Candidate 3", "Pairing"]);
  await expect(candidate("Candidate 1")).toHaveAttribute("aria-pressed", "true");
  // A new Candidate never takes a name in use.
  await add.click();
  await add.click();
  await expect(candidates).toHaveText(["Site fonts", "Candidate 1", "Candidate 3", "Pairing", "Candidate 4", "Candidate 5"]);

  await candidate("Site fonts").click();
  await expect(remove).toHaveCount(0);
  await expect(name).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "--font-serif" })).toHaveCount(0);

  await page.reload();
  await expect(candidates).toHaveText(["Site fonts", "Candidate 1", "Candidate 3", "Pairing", "Candidate 4", "Candidate 5"]);
  await expect(candidate("Site fonts")).toHaveAttribute("aria-pressed", "true");
});

/** Candidate 1 with InterVariable on --font-serif, Candidate 2 with League Gothic, Candidate 2 active. */
async function twoCandidates(page: Page): Promise<void> {
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("button", { name: "Add candidate" }).click();
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("League Gothic.otf");
  await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  // Focus out of the Panel's fields, onto the page.
  await page.locator("h1").click();
}

test("pressing t cycles the Active candidate in order, back to Site fonts", async ({ page }) => {
  const h1 = page.locator("h1");
  await page.goto(`${servers.on}/`);
  await twoCandidates(page);

  await page.keyboard.press("t");
  await expect(h1).toHaveCSS("font-family", /Fixture Serif/);
  await expect(page.getByRole("button", { name: "Site fonts" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("t");
  await expect(h1).toHaveCSS("font-family", /InterVariable\.woff2/);
  await page.keyboard.press("t");
  await expect(h1).toHaveCSS("font-family", /League Gothic\.otf/);
  // A modifier the shortcut doesn't name must be off.
  await page.keyboard.press("Control+t");
  await page.keyboard.press("Alt+t");
  await expect(h1).toHaveCSS("font-family", /League Gothic\.otf/);
});

declare global {
  interface Window {
    __unloadedFaces: string[];
  }
}

/** Resolves once every face in document.fonts has loaded. */
async function facesLoaded(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].every((face) => face.status === "loaded")))
    .toBe(true);
}

/**
 * From now on, on every animation frame, notes each Folder or Dropped font
 * the page's text names that has no face in document.fonts, or one that
 * isn't loaded.
 * Returns a reader, which waits one more frame.
 */
async function watchFaces(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    window.__unloadedFaces = [];
    const unquoted = (family: string): string => family.replace(/^"(.*)"$/, "$1");
    const check = (): void => {
      for (const element of document.querySelectorAll("h1, main > p")) {
        const family = unquoted(getComputedStyle(element).fontFamily);
        // The site's own font.
        if (!/\.(woff2?|ttf|otf)\b/.test(family)) continue;
        const statuses = [...document.fonts].filter((face) => unquoted(face.family) === family).map((face) => face.status);
        if (!statuses.length || statuses.some((status) => status !== "loaded")) {
          window.__unloadedFaces.push(`${family}: ${statuses.join() || "no face"}`);
        }
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });
  return async () => {
    await page.evaluate(() => new Promise(requestAnimationFrame));
    return page.evaluate(() => window.__unloadedFaces);
  };
}

test("switching Candidates whose fonts have loaded never shows text without its face loaded", async ({ page }) => {
  const h1 = page.locator("h1");
  await page.goto(`${servers.on}/`);
  await twoCandidates(page);
  await page.getByRole("button", { name: "Candidate 1", exact: true }).click();
  await expect(h1).toHaveCSS("font-family", /InterVariable\.woff2/);
  await facesLoaded(page);

  const unloaded = await watchFaces(page);
  for (const [name, font] of [
    ["Candidate 2", /League Gothic\.otf/],
    ["Candidate 1", /InterVariable\.woff2/],
    ["Candidate 2", /League Gothic\.otf/],
  ] as const) {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(h1).toHaveCSS("font-family", font);
  }
  expect(await unloaded()).toEqual([]);
});

test("typing a size-adjust never shows text without its face loaded, nor the other Assignments' text", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  // Body text, through --font-sans, keeps its face while --font-serif changes.
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("JetBrains Mono.ttf");
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await facesLoaded(page);

  const unloaded = await watchFaces(page);
  await page.getByLabel("--font-serif size-adjust %").pressSequentially("150");
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].map((face) => face.sizeAdjust).sort()))
    .toEqual(["100%", "150%"]);
  expect(await unloaded()).toEqual([]);
});

test("pressing the shortcut quickly ends on the right Candidate, with its fonts applied", async ({ page }) => {
  const h1 = page.locator("h1");
  // Once slow, Candidate 2's font takes long enough that a switch to it
  // finishes loading after the switches pressed later.
  let slow = false;
  let slowLoads = 0;
  let pending = 0;
  await page.route("**/__typetron/fonts/League%20Gothic.otf", async (route) => {
    pending++;
    if (slow) {
      slowLoads++;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await route.continue();
    pending--;
  });
  await page.goto(`${servers.on}/`);
  await twoCandidates(page);
  slow = true;

  // Site fonts, Candidate 1, Candidate 2, Site fonts, Candidate 1.
  for (let press = 0; press < 5; press++) await page.keyboard.press("t");
  await expect(page.getByRole("button", { name: "Candidate 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(h1).toHaveCSS("font-family", /InterVariable\.woff2/);
  // The slow switch to Candidate 2 has loaded by now, and changed nothing.
  await expect.poll(() => pending).toBe(0);
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 200)));
  expect(slowLoads).toBe(1);
  expect(await h1.evaluate((element) => getComputedStyle(element).fontFamily)).toMatch(/InterVariable\.woff2/);
  expect(await page.evaluate(() => [...document.fonts].map((face) => face.family))).toEqual([
    expect.stringMatching(/InterVariable\.woff2/),
  ]);
});

test("a Folder font that fails to load doesn't hold up the switch", async ({ page }) => {
  await page.route("**/__typetron/fonts/JetBrains%20Mono.ttf", (route) => route.fulfill({ status: 404 }));
  await page.goto(`${servers.on}/`);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("JetBrains Mono.ttf");
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
});

test("the shortcut does nothing while focus is in a field, in a shadow root too", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await twoCandidates(page);
  const fields = [
    page.getByLabel("Search", { exact: true }),
    page.getByLabel("Field in a shadow root"),
    // The Panel's own fields.
    page.getByLabel("Name", { exact: true }),
    page.getByRole("combobox", { name: "--font-serif" }),
  ];
  for (const field of fields) {
    await field.focus();
    await page.keyboard.press("t");
    await expect(page.locator("h1")).toHaveCSS("font-family", /League Gothic\.otf/);
  }
  await expect(fields[0]!).toHaveValue("t");
  await expect(fields[1]!).toHaveValue("t");
});

/** Serves the home page with the Panel's `shortcut` attribute set to this, as the option would. */
async function withShortcut(page: Page, shortcut: string): Promise<void> {
  await page.unroute(`${servers.on}/`);
  await page.route(`${servers.on}/`, async (route) => {
    const response = await route.fetch();
    const body = (await response.text()).replace(/ shortcut="[^"]*"/, ` shortcut="${shortcut}"`);
    await route.fulfill({ response, body });
  });
}

test("the Panel follows a custom shortcut, and has none with false", async ({ page }) => {
  const h1 = page.locator("h1");
  const siteFonts = page.getByRole("button", { name: "Site fonts" });
  await withShortcut(page, "{&quot;code&quot;:&quot;KeyY&quot;,&quot;altKey&quot;:true}");
  await page.goto(`${servers.on}/`);
  await twoCandidates(page);
  await page.keyboard.press("t");
  await page.keyboard.press("y");
  await expect(h1).toHaveCSS("font-family", /League Gothic\.otf/);
  await page.keyboard.press("Alt+KeyY");
  await expect(siteFonts).toHaveAttribute("aria-pressed", "true");

  await withShortcut(page, "false");
  await page.reload();
  await expect(siteFonts).toBeVisible();
  await page.keyboard.press("t");
  await expect(siteFonts).toHaveAttribute("aria-pressed", "true");
  await expect(h1).toHaveCSS("font-family", /Fixture Serif/);
});

/** The rendered width of an element's text. */
function textWidth(locator: Locator): Promise<number> {
  return locator.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return range.getBoundingClientRect().width;
  });
}

test("size-adjust changes the rendered size, and one font can carry two on two Targets", async ({ page }) => {
  const h1 = page.locator("h1");
  const bodyText = page.locator("main > p").first();
  await page.goto(`${servers.on}/`);
  await expect(page.getByLabel("--font-serif size-adjust %")).toBeDisabled();
  for (const token of ["--font-serif", "--font-mono"]) {
    await page.getByRole("combobox", { name: token }).selectOption("InterVariable.woff2");
  }
  await expect
    .poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length))
    .toBe(2);
  const [h1Width, bodyWidth] = [await textWidth(h1), await textWidth(bodyText)];

  await page.getByLabel("--font-serif size-adjust %").fill("150");
  await page.getByLabel("--font-mono size-adjust %").fill("50");
  await expect.poll(async () => (await textWidth(h1)) / h1Width).toBeCloseTo(1.5, 1);
  // The fixture's --font-sans points at --font-mono, so body text follows it.
  await expect.poll(async () => (await textWidth(bodyText)) / bodyWidth).toBeCloseTo(0.5, 1);
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
});

test("a variable font on a Token target renders the weight the site asks for, in-between ones too", async ({ page }) => {
  const h1 = page.locator("h1");
  await page.goto(`${servers.on}/`);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await expect(h1).toHaveCSS("font-family", /InterVariable\.woff2/);
  await facesLoaded(page);
  // The site's own weight on the heading, as its theme would set it.
  const widthAt = async (weight: string) => {
    await h1.evaluate((element: HTMLElement, weight) => (element.style.fontWeight = weight), weight);
    return textWidth(h1);
  };
  const [at400, at450, at700] = [await widthAt("400"), await widthAt("450"), await widthAt("700")];
  expect(at450).toBeGreaterThan(at400);
  expect(at450).toBeLessThan(at700);
});

declare global {
  interface Window {
    __clipboard: string[];
  }
}

/**
 * Replaces the clipboard with a recorder before the page loads: clipboard
 * permissions aren't reliable in Firefox and WebKit. Returns a reader of
 * everything written to it.
 */
async function recordClipboard(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    window.__clipboard = [];
    navigator.clipboard.writeText = async (text) => {
      window.__clipboard.push(text);
    };
  });
  return () => page.evaluate(() => window.__clipboard);
}

test("Copy Export writes the Active candidate's Export to the clipboard", async ({ page }) => {
  const clipboard = await recordClipboard(page);
  await page.goto(`${servers.on}/`);
  await componentsReady(page);
  await page.getByRole("combobox", { name: "--font-serif" }).selectOption("InterVariable.woff2");
  await page.getByRole("spinbutton", { name: "--font-serif size-adjust %" }).fill("90");
  // The fixture's --font-sans is var(--font-mono): its generic family is mono's.
  await page.getByRole("combobox", { name: "--font-sans" }).selectOption("JetBrains Mono.ttf");
  await addSelector(page, "p");
  await page.getByRole("combobox", { name: "p", exact: true }).selectOption("League Gothic.otf");
  await page.getByRole("spinbutton", { name: "p weight" }).fill("700");
  await scan(page);
  await addGroup(page, serifFamily);
  await groupFont(page, serifFamily).selectOption("Literata Regular.woff");

  await page.getByRole("button", { name: "Copy Export" }).click();
  await expect(page.getByRole("status")).toHaveText("Copied.");
  const candidate: Candidate = await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem("typetron")!);
    return state.candidates[state.active];
  });
  const [serif] = candidate.groups!;
  const expected = exportCss(candidate, {
    tokens: {
      "--font-serif": '"Fixture Serif", Georgia, serif',
      "--font-mono": '"Fixture Mono", ui-monospace, monospace',
      "--font-sans": '"Fixture Mono", ui-monospace, monospace',
    },
    groups: { [serif!]: ["h1", "fixture-card >>> h3"] },
    shadows: { p: ["fixture-card >>> p"] },
  });
  expect(expected).toContain('--font-sans: "JetBrains Mono", monospace;');
  expect(await clipboard()).toEqual([expected]);
});

test("Clear removes all saved state and Dropped fonts, and the page goes back to Site fonts", async ({ page, request }) => {
  const fonts = await (await request.get(`${servers.on}/__typetron/fonts.json`)).json();
  const serif = page.getByRole("combobox", { name: "--font-serif" });
  await page.goto(`${servers.on}/`);
  await dropFiles(page, [droppedGothic]);
  await serif.selectOption("InterVariable.woff2");
  await page.getByRole("combobox", { name: "--font-mono" }).selectOption("Dropped Gothic.otf (dropped)");
  await expect(page.locator("h1")).toHaveCSS("font-family", /InterVariable\.woff2/);
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /Dropped Gothic\.otf/);

  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("h1")).toHaveCSS("font-family", /Fixture Serif/);
  await expect(page.locator("main > p").first()).toHaveCSS("font-family", /Fixture Mono/);
  await expect(serif).toHaveValue("");
  await expect(serif.locator("option")).toHaveText(["Site font", ...fonts]);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
  await page.reload();
  await expect(serif.locator("option")).toHaveText(["Site font", ...fonts]);
});

test("every Panel control can be reached and used from the keyboard", async ({ page, browserName }) => {
  // WebKit, like Safari, only tabs to buttons and links with Alt.
  const tab = () => page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const [sans, serif, mono] = tokens.map((token) => page.getByRole("combobox", { name: token }));
  const bodyText = page.locator("main > p").first();
  /** Tabs forward to a control, past controls the test doesn't count. */
  const tabTo = async (control: Locator) => {
    for (let presses = 0; presses < 40 && !(await control.evaluate((el) => el.matches(":focus"))); presses++) {
      await tab();
    }
    await expect(control).toBeFocused();
  };
  const clipboard = await recordClipboard(page);
  await page.goto(`${servers.on}/`);
  await expect(sans!).toBeVisible();

  // The Panel comes after the site's own controls.
  const siteFonts = button("Site fonts");
  await tabTo(siteFonts);
  await page.keyboard.press("Enter");
  await expect(siteFonts).toHaveAttribute("aria-pressed", "true");
  await expect(siteFonts).toBeFocused();
  await tab();
  await page.keyboard.press("Enter");
  await expect(button("Candidate 1")).toHaveAttribute("aria-pressed", "true");
  await expect(button("Candidate 1")).toBeFocused();

  await tab();
  await expect(button("Add candidate")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
  await page.keyboard.type("Pairing");
  await expect(button("Pairing")).toHaveAttribute("aria-pressed", "true");
  await tab();
  await expect(button("Remove candidate")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(button("Pairing")).toHaveCount(0);
  await expect(button("Candidate 1")).toBeFocused();

  for (const control of [button("Add candidate"), page.getByLabel("Name", { exact: true }), button("Remove candidate"), sans!]) {
    await tab();
    await expect(control).toBeFocused();
  }
  await page.keyboard.type("J");
  await expect(bodyText).toHaveCSS("font-family", /JetBrains Mono\.ttf/);
  await tab();
  await expect(page.getByLabel("--font-sans size-adjust %")).toBeFocused();
  await page.keyboard.type("80");
  await expect(page.getByLabel("--font-sans size-adjust %")).toHaveValue("80");

  // The size-adjust of a Target without a font is skipped.
  const selectorField = page.getByRole("textbox", { name: "Selector", exact: true });
  for (const control of [serif!, mono!, selectorField]) {
    await tab();
    await expect(control).toBeFocused();
  }
  const meta = page.locator("main .meta");
  const metaFont = page.getByRole("combobox", { name: ".meta", exact: true });
  await page.keyboard.type(".meta");
  await page.keyboard.press("Enter");
  await expect(metaFont).toBeVisible();
  await expect(selectorField).toBeFocused();
  for (const control of [button("Add selector"), metaFont]) {
    await tab();
    await expect(control).toBeFocused();
  }
  await page.keyboard.type("I");
  await expect(meta).toHaveCSS("font-family", /InterVariable\.woff2/);
  for (const [label, value] of [["size-adjust %", "90"], ["weight", "450"], ["line height", "2"], ["letter spacing em", "0.25"]]) {
    await tab();
    const field = page.getByRole("spinbutton", { name: `.meta ${label}` });
    await expect(field).toBeFocused();
    await page.keyboard.type(value!);
    await expect(field).toHaveValue(value!);
  }
  await expect(meta).toHaveCSS("font-weight", "450");
  await tab();
  await expect(button("Remove .meta")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(metaFont).toHaveCount(0);
  await expect(meta).toHaveCSS("font-family", /Fixture Locked/);
  await expect(selectorField).toBeFocused();

  const scanButton = button("Scan page");
  for (const control of [button("Add selector"), scanButton]) {
    await tab();
    await expect(control).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(scanButton).toBeFocused();
  // The first Group is body text's.
  const firstGroup = page.getByRole("group", { name: "Groups" }).getByRole("button").first();
  await tab();
  await expect(firstGroup).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(firstGroup).toBeFocused();
  // The new Group target's row comes before the Scan.
  const backTab = () => page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await backTab();
  await backTab();
  await expect(page.getByRole("button", { name: /^Remove "?Fixture Mono/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Remove "?Fixture Mono/ })).toHaveCount(0);
  await expect(scanButton).toBeFocused();

  // Past the Scan's other findings, which differ between browsers.
  const suggestion = page.getByRole("group", { name: "Suggested selectors" }).getByRole("button", { name: "Add body", exact: true });
  await tabTo(suggestion);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "body", exact: true })).toBeVisible();
  await expect(suggestion).toBeFocused();

  const copyExport = button("Copy Export");
  await tabTo(copyExport);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toHaveText("Copied.");
  expect(await clipboard()).toHaveLength(1);
  await expect(copyExport).toBeFocused();

  const picker = page.getByLabel("Add font files");
  await tabTo(picker);
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.press("Space");
  await (await chooser).setFiles([droppedGothic]);
  await expect(mono!.locator("option").last()).toHaveText("Dropped Gothic.otf (dropped)");
  await expect(picker).toBeFocused();
  await tab();
  await expect(button("Clear")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bodyText).toHaveCSS("font-family", /Fixture Mono/);
  await expect(button("Clear")).toBeFocused();
});

for (const route of ["/", "/blog/", "/blog/first-post/"]) {
  test(`the Panel's styles don't change the site on ${route}`, async ({ page }) => {
    const siteStyles = async (origin: string) => {
      await page.goto(origin + route);
      await componentsReady(page);
      if (origin === servers.on) await expect(page.getByRole("button", { name: "Clear" })).toBeVisible();
      // Every site element, and those in the fixture's open shadow roots.
      return page.evaluate(() =>
        [...document.querySelectorAll("html, body, body *:not(script, typetron-panel)")]
          .flatMap((element) => [element, ...(element.shadowRoot?.querySelectorAll("*") ?? [])])
          .map((element) => {
            const style = getComputedStyle(element);
            return [element.tagName, style.fontFamily, style.fontSize, style.lineHeight, style.color, style.margin].join(" ");
          }),
      );
    };
    expect(await siteStyles(servers.on)).toEqual(await siteStyles(servers.off));
  });
}

test("the site's CSS and Selector targets don't change the Panel", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  // A font on --font-sans first, so every Panel control is enabled in both measures.
  await page.getByRole("combobox", { name: "--font-sans" }).selectOption("InterVariable.woff2");
  // Each distinct look in the Panel: the Selector targets' rows add more of
  // the same controls, and nothing else.
  const panelStyles = async () =>
    new Set(
      await page.locator("typetron-panel").evaluate((panel) =>
        [...panel.shadowRoot!.querySelectorAll("*")].map((element) => {
          const style = getComputedStyle(element);
          return [
            element.tagName,
            style.fontFamily,
            style.fontSize,
            style.fontWeight,
            style.lineHeight,
            style.color,
            style.letterSpacing,
            style.textTransform,
          ].join(" ");
        }),
      ),
    );
  const before = await panelStyles();

  // Selector targets that match the Panel's element and its element types,
  // with every Adjustment.
  for (const selector of ["button, input", "*"]) {
    await addSelector(page, selector);
    await page.getByRole("combobox", { name: selector, exact: true }).selectOption("League Gothic.otf");
    for (const [label, value] of Object.entries({ weight: "900", "line height": "3", "letter spacing em": "0.5" })) {
      await page.getByRole("spinbutton", { name: `${selector} ${label}` }).fill(value);
    }
  }
  await expect(page.locator("main button")).toHaveCSS("letter-spacing", /px/);
  // The site's fonts change, and it styles body and the Panel's element types.
  await page.getByRole("combobox", { name: "--font-sans" }).selectOption("League Gothic.otf");
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      body { color: rgb(255, 0, 0); font: italic 30px/3 serif; letter-spacing: 2px; text-transform: uppercase; }
      section, h2, label, select, option, button, input { font-family: "Site Rule" !important; color: rgb(255, 0, 0) !important; }
    `);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  });
  expect(await panelStyles()).toEqual(before);
  await expect(page.locator("typetron-panel")).not.toHaveAttribute("style");
});
