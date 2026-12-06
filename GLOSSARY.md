# Typetron

Try font files on a real Eleventy site while it runs on the local dev server, without installing the fonts or touching the production build, then export the CSS for the fonts you chose.

## Language

**Panel**:
Typetron's interface on the page, shown over the site only while Typetron is on.
_Avoid_: overlay, toolbar, widget

### Fonts

**Font source**:
Where a font comes from: a Folder font or a Dropped font.
_Avoid_: option A, option B, origin

**Folder font**:
A font file in the folder named by `TYPETRON`, served by the dev server.
_Avoid_: local font, system font

**Dropped font**:
A font file added through the Panel (dragged onto it or picked from disk) and kept in the browser.
_Avoid_: uploaded font, imported font

### Targets

**Target**:
What a font is applied to: a Token target, a Selector target or a Group target.
_Avoid_: slot, role

**Token target**:
One of the site's font tokens (`--font-sans`, `--font-serif`, `--font-mono`). Only the tokens the site defines are offered.
_Avoid_: headings, body, variable

**Selector target**:
A CSS selector typed by the user, such as `a` or `.meta`.
_Avoid_: rule, tag target, class target

**Group target**:
A Target made of one Group.

**Group**:
The elements whose font family, as the site ships it, is one given family. Defined by that family name, so it finds the same kind of elements on every page.
_Avoid_: cluster, tag group, class group

**Scan**:
A pass over the page, including open shadow roots, that finds Groups and suggests Selector targets.
_Avoid_: crawl, sweep

### Comparing

**Candidate**:
A complete set of Assignments for the whole page, compared against other Candidates.
_Avoid_: option, variant, preset

**Site fonts**:
The Candidate with no Assignments: the site exactly as it ships. Always present, always first.
_Avoid_: current, original, default

**Assignment**:
One font on one Target inside a Candidate.
_Avoid_: binding, mapping, pick

**Active candidate**:
The Candidate currently applied to the page.
_Avoid_: selected candidate, current candidate

**Adjustment**:
A setting on an Assignment that changes how its font renders: size adjust, weight, line height or letter spacing. Size adjust works on any Target; the others only on Selector and Group targets.
_Avoid_: fine-tune, tweak

**Export**:
The CSS that reproduces the Active candidate on the real site, copied from the Panel.
_Avoid_: download, output
