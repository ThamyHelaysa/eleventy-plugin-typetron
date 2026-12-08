import { describe, expect, test } from "vitest";
import { exportCss, type PageFacts } from "./export.ts";
import type { Candidate } from "./panel.ts";

// The fixture's tokens, as its theme writes them.
const page: PageFacts = {
  tokens: {
    "--font-serif": '"Fixture Serif", Georgia, serif',
    "--font-mono": '"Fixture Mono", ui-monospace, monospace',
    "--font-sans": "system-ui, sans-serif",
  },
  groups: {},
  shadows: {},
};

describe("exportCss", () => {
  test("Site fonts export nothing", () => {
    expect(exportCss({ name: "Site fonts", assignments: [] }, page)).toBe("");
  });

  test("a Token target exports its face, then the token: the new family and the site's generic family", () => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [{ target: { token: "--font-serif" }, font: { folder: "Literata Regular.woff" } }],
    };
    expect(exportCss(candidate, page)).toBe(
      [
        "@font-face {",
        '  font-family: "Literata Regular";',
        '  src: url("Literata Regular.woff");',
        "  font-weight: 1 1000;",
        "}",
        "",
        ":root {",
        '  --font-serif: "Literata Regular", serif;',
        "}",
      ].join("\n"),
    );
  });

  test.for([
    ["--font-serif", '"Fixture Serif", Georgia, serif', "serif"],
    ["--font-mono", '"Fixture Mono", ui-monospace, monospace', "monospace"],
    ["--font-sans", "system-ui, sans-serif", "sans-serif"],
    ["--font-sans", "Inter,SANS-SERIF ", "sans-serif"],
    ["--font-sans", '"Fixture Sans", Arial', undefined],
    ["--font-sans", '"Ends, with a comma, sans-serif"', undefined],
    ["--font-sans", undefined, undefined],
  ] as const)("%s set to %s falls back to %s", ([token, value, generic]) => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [{ target: { token }, font: { folder: "Inter.woff2" } }],
    };
    const tokens = value === undefined ? {} : { [token]: value };
    expect(exportCss(candidate, { ...page, tokens })).toContain(
      `  ${token}: "Inter"${generic ? `, ${generic}` : ""};\n`,
    );
  });

  test("size-adjust goes on the face when set; one font with two gets one face for each", () => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [
        { target: { token: "--font-serif" }, font: { folder: "Inter.woff2" }, sizeAdjust: 90 },
        { target: { token: "--font-mono" }, font: { folder: "Inter.woff2" } },
        { target: { token: "--font-sans" }, font: { folder: "Inter.woff2" }, sizeAdjust: 90 },
      ],
    };
    expect(exportCss(candidate, page)).toBe(
      [
        "@font-face {",
        '  font-family: "Inter";',
        '  src: url("Inter.woff2");',
        "  font-weight: 1 1000;",
        "  size-adjust: 90%;",
        "}",
        "",
        "@font-face {",
        '  font-family: "Inter 2";',
        '  src: url("Inter.woff2");',
        "  font-weight: 1 1000;",
        "}",
        "",
        ":root {",
        '  --font-serif: "Inter", serif;',
        '  --font-mono: "Inter 2", monospace;',
        '  --font-sans: "Inter", sans-serif;',
        "}",
      ].join("\n"),
    );
  });

  test("a Dropped font gets its own face, even under a Folder font's file name; quotes in a name stay text", () => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [
        { target: { token: "--font-serif" }, font: { folder: "Inter.woff2" } },
        { target: { token: "--font-mono" }, font: { dropped: "Inter.woff2" } },
        { target: { token: "--font-sans" }, font: { dropped: 'My "Font"\\1.ttf' } },
      ],
    };
    const css = exportCss(candidate, page);
    expect(css).toContain('@font-face {\n  font-family: "Inter";\n  src: url("Inter.woff2");\n');
    expect(css).toContain('@font-face {\n  font-family: "Inter 2";\n  src: url("Inter.woff2");\n');
    expect(css).toContain('  font-family: "My \\"Font\\"\\\\1";\n  src: url("My \\"Font\\"\\\\1.ttf");\n');
    expect(css).toContain('  --font-mono: "Inter 2", monospace;\n');
  });

  test("Selector targets export one rule each with their Adjustments, in the order they were added", () => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [
        {
          target: { selector: ".meta" },
          font: { folder: "Inter.woff2" },
          weight: 450,
          lineHeight: 1.5,
          letterSpacing: -0.02,
        },
        { target: { selector: "h1, h2" }, font: { folder: "Inter.woff2" } },
      ],
      // button has no Assignment.
      selectors: ["h1, h2", "button", ".meta"],
    };
    expect(exportCss(candidate, page)).toBe(
      [
        "@font-face {",
        '  font-family: "Inter";',
        '  src: url("Inter.woff2");',
        "  font-weight: 1 1000;",
        "}",
        "",
        "h1, h2 {",
        '  font-family: "Inter";',
        "}",
        "",
        ".meta {",
        '  font-family: "Inter";',
        "  font-weight: 450;",
        "  line-height: 1.5;",
        "  letter-spacing: -0.02em;",
        "}",
      ].join("\n"),
    );
  });

  test("Group targets export as comments saying where they applied, after the rules", () => {
    const serif = '"Fixture Serif", Georgia, serif';
    const tricky = '"Ends a */ comment", monospace';
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [
        { target: { group: serif }, font: { folder: "Inter.woff2" }, weight: 700 },
        { target: { selector: "p" }, font: { folder: "Inter.woff2" } },
        { target: { group: tricky }, font: { folder: "Inter.woff2" } },
      ],
      selectors: ["p"],
      // system-ui has no Assignment.
      groups: [serif, "system-ui", tricky],
    };
    const groups = { [serif]: ["h1", "fixture-card >>> h3"], "system-ui": ["button"] };
    expect(exportCss(candidate, { ...page, groups })).toBe(
      [
        "@font-face {",
        '  font-family: "Inter";',
        '  src: url("Inter.woff2");',
        "  font-weight: 1 1000;",
        "}",
        "",
        "p {",
        '  font-family: "Inter";',
        "}",
        "",
        "/*",
        '  Group "Fixture Serif", Georgia, serif: no selector reaches it.',
        "  Where it applied on this page: h1, fixture-card >>> h3",
        '  font-family: "Inter";',
        "  font-weight: 700;",
        "*/",
        "",
        "/*",
        '  Group "Ends a * / comment", monospace: no selector reaches it.',
        "  Where it applied on this page: nowhere",
        '  font-family: "Inter";',
        "*/",
      ].join("\n"),
    );
  });

  test("a Selector target that matched inside shadow roots keeps its rule and adds a comment, after the Groups'", () => {
    const candidate: Candidate = {
      name: "Candidate 1",
      assignments: [
        { target: { selector: "p" }, font: { folder: "Inter.woff2" } },
        { target: { selector: "h1" }, font: { folder: "Inter.woff2" } },
        { target: { group: "system-ui" }, font: { folder: "Inter.woff2" } },
      ],
      selectors: ["p", "h1", "h3"],
      groups: ["system-ui"],
    };
    // h3 matched in a shadow root, but has no Assignment.
    const shadows = { p: ["fixture-card >>> p", "x-outer >>> x-inner >>> p"], h1: [], h3: ["fixture-card >>> h3"] };
    expect(exportCss(candidate, { ...page, shadows, groups: { "system-ui": ["button"] } })).toBe(
      [
        "@font-face {",
        '  font-family: "Inter";',
        '  src: url("Inter.woff2");',
        "  font-weight: 1 1000;",
        "}",
        "",
        "p {",
        '  font-family: "Inter";',
        "}",
        "",
        "h1 {",
        '  font-family: "Inter";',
        "}",
        "",
        "/*",
        "  Group system-ui: no selector reaches it.",
        "  Where it applied on this page: button",
        '  font-family: "Inter";',
        "*/",
        "",
        "/*",
        "  p: its rule doesn't reach inside shadow roots.",
        "  Where it applied there on this page: fixture-card >>> p, x-outer >>> x-inner >>> p",
        "*/",
      ].join("\n"),
    );
  });
});
