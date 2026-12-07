import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { prefixed, servers } from "../../playwright.config.ts";

// Font files directly in test/fixture/fonts. OFL.txt and nested/Nested.woff2
// are there too and must never be listed or served.
const folderFonts = [
  "InterVariable.woff2",
  "JetBrains Mono.ttf",
  "League Gothic.otf",
  "Literata Regular.woff",
];
const pages = ["/", "/blog/", "/blog/first-post/"];
const panelMarkup = (prefix: string, shortcut: string) =>
  `<typetron-panel shortcut="${shortcut}"></typetron-panel><script type="module" src="${prefix}__typetron/panel.js"></script>`;

test.describe("TYPETRON on", () => {
  test("fonts.json lists the font files directly in the folder", async ({ request }) => {
    const response = await request.get(`${servers.on}/__typetron/fonts.json`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("application/json");
    expect(await response.json()).toEqual(folderFonts);
  });

  test("serves a listed font file, including one with a space in its name", async ({ request }) => {
    const response = await request.get(`${servers.on}/__typetron/fonts/Literata%20Regular.woff`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("font/woff");
    const file = new URL("../fixture/fonts/Literata Regular.woff", import.meta.url);
    expect(await response.body()).toEqual(readFileSync(file));
  });

  // Each file exists on disk; the last path's encoding is malformed.
  for (const path of [
    "..%2Ffonts%2FInterVariable.woff2",
    "..%2Feleventy.config.js",
    "nested/Nested.woff2",
    "nested%2FNested.woff2",
    "OFL.txt",
    "%E0%A4%A",
  ]) {
    test(`fonts/${path} is a 404`, async ({ request }) => {
      const response = await request.get(`${servers.on}/__typetron/fonts/${path}`);
      expect(response.status()).toBe(404);
    });
  }

  test("serves the Panel script", async ({ request }) => {
    const response = await request.get(`${servers.on}/__typetron/panel.js`);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toContain("text/javascript");
  });

  for (const route of pages) {
    test(`${route} carries the Panel before </body> and the live reload client`, async ({ request }) => {
      const html = await (await request.get(servers.on + route)).text();
      expect(html).toContain(`${panelMarkup("/", "{&quot;key&quot;:&quot;t&quot;}")}</body>`);
      expect(html).toContain("reload-client.js");
    });
  }
});

test.describe("TYPETRON on, under pathPrefix /prefix/", () => {
  test("serves the routes under the prefix", async ({ request }) => {
    expect(await (await request.get(`${prefixed}/__typetron/fonts.json`)).json()).toEqual(folderFonts);
    expect((await request.get(`${prefixed}/__typetron/fonts/InterVariable.woff2`)).status()).toBe(200);
    expect((await request.get(`${prefixed}/__typetron/panel.js`)).status()).toBe(200);
  });

  test("the routes without the prefix are a 404", async ({ request }) => {
    expect((await request.get(`${new URL(prefixed).origin}/__typetron/fonts.json`)).status()).toBe(404);
  });

  // The prefix server's config sets a custom shortcut: the option reaches the Panel.
  for (const route of pages) {
    test(`${route} carries the Panel with its script under the prefix`, async ({ request }) => {
      const shortcut = "{&quot;code&quot;:&quot;KeyY&quot;,&quot;altKey&quot;:true}";
      expect(await (await request.get(prefixed + route)).text()).toContain(`${panelMarkup("/prefix/", shortcut)}</body>`);
    });
  }
});

test.describe("TYPETRON off", () => {
  for (const route of ["fonts.json", "fonts/InterVariable.woff2", "panel.js"]) {
    test(`/__typetron/${route} is a 404`, async ({ request }) => {
      expect((await request.get(`${servers.off}/__typetron/${route}`)).status()).toBe(404);
    });
  }

  for (const route of pages) {
    test(`${route} has nothing from Typetron`, async ({ request }) => {
      const html = await (await request.get(servers.off + route)).text();
      expect(html).toContain("</body>");
      expect(html).not.toMatch(/__typetron|typetron-panel/);
    });
  }
});

// The fixture's own dev-server middleware sets this header on every response.
test("the site's own middleware still runs with Typetron on and off", async ({ request }) => {
  for (const url of [
    `${servers.on}/`,
    `${servers.on}/__typetron/fonts.json`,
    `${servers.on}/assets/site.css`,
    `${servers.off}/`,
  ]) {
    expect((await request.get(url)).headers()["x-fixture-middleware"], url).toBe("ran");
  }
});
