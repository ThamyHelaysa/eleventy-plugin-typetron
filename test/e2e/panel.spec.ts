import { readFileSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { servers } from "../../playwright.config.ts";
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
    await expect
      .poll(() => page.evaluate(() => [...document.fonts].filter((face) => face.status === "loaded").length))
      .toBe(1);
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
  await page.goto(`${servers.on}/`);
  await expect(sans!).toBeVisible();

  // The Panel comes after the site's own controls.
  const siteFonts = button("Site fonts");
  for (let presses = 0; presses < 20 && !(await siteFonts.evaluate((el) => el.matches(":focus"))); presses++) {
    await tab();
  }
  await expect(siteFonts).toBeFocused();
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
  const picker = page.getByLabel("Add font files");
  for (const control of [serif!, mono!, picker]) {
    await tab();
    await expect(control).toBeFocused();
  }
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

test("the site's CSS doesn't change the Panel", async ({ page }) => {
  await page.goto(`${servers.on}/`);
  // A font on --font-sans first, so every Panel control is enabled in both measures.
  await page.getByRole("combobox", { name: "--font-sans" }).selectOption("InterVariable.woff2");
  const panelStyles = () =>
    page.locator("typetron-panel").evaluate((panel) =>
      [...panel.shadowRoot!.querySelectorAll("*")].map((element) => {
        const style = getComputedStyle(element);
        return [element.tagName, style.fontFamily, style.fontSize, style.color, style.letterSpacing, style.textTransform].join(" ");
      }),
    );
  const before = await panelStyles();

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
});
