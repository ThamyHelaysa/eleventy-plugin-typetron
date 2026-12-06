import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

// The dev server writes pages to the output folder. Nothing from the plugin
// may end up there, with or without TYPETRON: the panel is injected into the
// response only.
const pluginMarks = /__typetron|typetron-panel/;

for (const mode of ["on", "off", "prefix"]) {
  test(`_site-${mode} has the pages and nothing from the plugin`, () => {
    const output = fileURLToPath(new URL(`../fixture/_site-${mode}/`, import.meta.url));
    const files = readdirSync(output, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(output, join(entry.parentPath, entry.name)));

    expect(files).toEqual(
      expect.arrayContaining(["index.html", "blog/index.html", "blog/first-post/index.html"]),
    );
    for (const file of files) {
      expect(readFileSync(join(output, file), "utf8"), file).not.toMatch(pluginMarks);
    }
  });
}
