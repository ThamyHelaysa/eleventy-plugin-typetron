// The Export: CSS that reproduces a Candidate on the real site. Pure, so it
// runs in Vitest as well as in the Panel.
import type { Assignment, Candidate, Target } from "./panel.ts";

/** What the Export needs from the page, beyond the Candidate. */
export interface PageFacts {
  /** Each Token target's value as the site ships it. */
  tokens: Record<string, string>;
  /** Where each Group target's elements are on this page. */
  groups: Record<string, string[]>;
  /** Where each Selector target matched inside open shadow roots. */
  shadows: Record<string, string[]>;
}

const genericFamilies = new Set([
  "serif",
  "sans-serif",
  "monospace",
  "cursive",
  "fantasy",
  "system-ui",
  "ui-serif",
  "ui-sans-serif",
  "ui-monospace",
  "ui-rounded",
  "math",
  "emoji",
  "fangsong",
]);

/**
 * Every face's weight range. A face's weight defaults to 400, and browsers
 * clamp a variable font's weight to it. The full range lets the site's
 * weights and the weight Adjustment reach any weight the font has, but a
 * static font then gets no synthetic bold.
 */
export const faceWeight = "1 1000";

/** Whether two Targets are the same one. */
export function sameTarget(a: Target, b: Target): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * A Selector or Group target's declarations, by property, with its
 * Adjustments: as Typetron applies them and as the Export writes them.
 */
export function declarations(assignment: Assignment, family: string): Record<string, string> {
  const { weight, lineHeight, letterSpacing } = assignment;
  return {
    "font-family": family,
    ...(weight !== undefined && { "font-weight": `${weight}` }),
    ...(lineHeight !== undefined && { "line-height": `${lineHeight}` }),
    ...(letterSpacing !== undefined && { "letter-spacing": `${letterSpacing}em` }),
  };
}

/** Text as a CSS string. */
function quote(text: string): string {
  return `"${text.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"`;
}

/** A comment, one line each; text in it can't close it early. */
function comment(lines: string[]): string {
  return `/*\n${lines.map((line) => `  ${line.replaceAll("*/", "* /")}\n`).join("")}*/`;
}

function rule(prelude: string, declarations: string[]): string {
  return `${prelude} {\n${declarations.map((declaration) => `  ${declaration}\n`).join("")}}`;
}

/**
 * The Export of a Candidate: one `@font-face` per font used, the Token
 * targets in `:root`, then the Selector targets' rules.
 */
export function exportCss(candidate: Candidate, page: PageFacts): string {
  // One face per font and size-adjust, named after the file without its
  // extension, numbered when that name is taken.
  const families = new Map<string, string>();
  const key = ({ font, sizeAdjust }: Assignment): string => JSON.stringify([font, sizeAdjust]);
  const faces: string[] = [];
  for (const assignment of candidate.assignments) {
    if (families.has(key(assignment))) continue;
    const { font, sizeAdjust } = assignment;
    const file = "folder" in font ? font.folder : font.dropped;
    const name = file.replace(/\.\w+$/, "");
    let family = name;
    for (let number = 2; [...families.values()].includes(family); number++) family = `${name} ${number}`;
    families.set(key(assignment), family);
    faces.push(
      rule("@font-face", [
        `font-family: ${quote(family)};`,
        `src: url(${quote(file)});`,
        `font-weight: ${faceWeight};`,
        ...(sizeAdjust === undefined ? [] : [`size-adjust: ${sizeAdjust}%;`]),
      ]),
    );
  }
  const familyOf = (assignment: Assignment): string => quote(families.get(key(assignment))!);

  const tokens = candidate.assignments.flatMap((assignment) => {
    if (!("token" in assignment.target)) return [];
    const { token } = assignment.target;
    // The last family in the site's value: a generic one is never quoted, so a
    // comma inside a quoted name can't be mistaken for one.
    const last = page.tokens[token]?.split(",").at(-1)!.trim().toLowerCase();
    const generic = last && genericFamilies.has(last) ? `, ${last}` : "";
    return [`${token}: ${familyOf(assignment)}${generic};`];
  });

  const declarationLines = (assignment: Assignment): string[] =>
    Object.entries(declarations(assignment, familyOf(assignment))).map(([name, value]) => `${name}: ${value};`);
  const assigned = (target: Target): Assignment | undefined =>
    candidate.assignments.find((assignment) => sameTarget(assignment.target, target));
  // In the order they were added, as Typetron applies them, so the later of
  // two equally specific rules still wins.
  const selectors = (candidate.selectors ?? []).flatMap((selector) => {
    const assignment = assigned({ selector });
    return assignment ? [rule(selector, declarationLines(assignment))] : [];
  });

  // No document-level selector picks out a Group, so it's left to the reader.
  const groups = (candidate.groups ?? []).flatMap((group) => {
    const assignment = assigned({ group });
    if (!assignment) return [];
    return [
      comment([
        `Group ${group}: no selector reaches it.`,
        `Where it applied on this page: ${page.groups[group]?.join(", ") || "nowhere"}`,
        ...declarationLines(assignment),
      ]),
    ];
  });

  const shadows = (candidate.selectors ?? []).flatMap((selector) =>
    assigned({ selector }) && page.shadows[selector]?.length
      ? [
          comment([
            `${selector}: its rule doesn't reach inside shadow roots.`,
            `Where it applied there on this page: ${page.shadows[selector].join(", ")}`,
          ]),
        ]
      : [],
  );

  return [...faces, ...(tokens.length ? [rule(":root", tokens)] : []), ...selectors, ...groups, ...shadows].join(
    "\n\n",
  );
}
