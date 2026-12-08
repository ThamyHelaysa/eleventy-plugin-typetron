# eleventy-plugin-typetron

[![CI](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/actions/workflows/ci.yml/badge.svg)](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/actions/workflows/ci.yml)

Typetron lets you try font files on your real Eleventy site while it runs on the local dev server.
You don't install the fonts on your system or copy them into your repo.
When you have decided, you copy the CSS for your theme from the Panel.
Typetron never writes to your site's files, and your build output stays identical.

> **Status: work in progress** tracked in [issues](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/issues). Not on npm yet.

[`GLOSSARY.md`](GLOSSARY.md) defines the terms this README uses, such as Candidate and Target.
[`docs/adr/`](docs/adr/) records the architecture decisions.

## Requirements

- Eleventy 3, or 4.0.0-alpha.12 and later
- Node 22 or later

CI tests the Panel in Chromium, Firefox and WebKit.

## Install

The package isn't on npm yet.
Build it from a clone:

```sh
git clone https://github.com/ThamyHelaysa/eleventy-plugin-typetron.git
cd eleventy-plugin-typetron
corepack pnpm install
corepack pnpm build
```

Install it from that folder into your site:

```sh
npm install --save-dev ../eleventy-plugin-typetron
```

Add it to your Eleventy config.
The package is an ES module.

```js
// eleventy.config.js
import typetron from "eleventy-plugin-typetron";

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(typetron);
}
```

## Turn it on

Start the dev server with `TYPETRON` set to a folder of font files:

```sh
TYPETRON=~/Downloads/fonts npx @11ty/eleventy --serve
```

If your `start` script runs `eleventy --serve`, `TYPETRON=~/Downloads/fonts npm start` works too.

Typetron turns on only when both of these hold:

- Eleventy runs its dev server (`--serve`).
- `TYPETRON` names a folder.

A build or `--watch` never turns it on, even with `TYPETRON` set.
Without `TYPETRON`, the plugin registers nothing.

Typetron expands a leading `~` to your home folder itself, so `TYPETRON="~/My fonts"` works in quotes.
It resolves a relative path against the folder you start Eleventy from.

The Panel lists every `.woff2`, `.woff`, `.ttf` and `.otf` file directly in that folder.
The dev server serves only those files, under `<pathPrefix>__typetron/fonts/`.
Subfolders, other files and `../` paths get a 404.
If Typetron can't read the folder, the Panel shows why and works with Dropped fonts only.

## Use the Panel

While Typetron is on, the Panel sits over the bottom-right corner of every HTML page the dev server sends.
The plugin adds the Panel to the dev server's response.
Your output folder keeps the files Eleventy wrote.

### Candidates

A Candidate is a complete set of Assignments for the whole page.
Site fonts is always the first Candidate.
It has no Assignments, so it shows the site exactly as it ships.

The Panel starts with Site fonts and Candidate 1.

- **Add candidate** adds an empty Candidate and makes it active.
- **Name** renames the Active candidate.
- **Remove candidate** deletes the Active candidate.
- Click a Candidate, or press the shortcut, to make it the Active candidate.

### Fonts

Each Target's font list holds the Folder fonts and the Dropped fonts.
To add a Dropped font, drag a font file onto the Panel, or pick one with **Add font files**.
The Panel keeps its bytes in your browser's IndexedDB.
A Dropped font with the same file name replaces the earlier one.

When an Assignment's font is gone, the Panel marks it as missing.
Typetron skips that Assignment and keeps it, so it applies again once the font is back.

### Targets

- **Token targets** are `--font-sans`, `--font-serif` and `--font-mono`.
  The Panel offers each one only when your site gives it a value on the root element.
  An Assignment on a token reaches every element your CSS styles with that token, in open shadow roots too.
- **Selector targets** are CSS selectors you type, such as `a` or `.meta`.
  Type one in **Selector** and press **Add selector**.
- **Group targets** come from the Scan.
  **Scan page** lists the page's Groups, inside open shadow roots too.
  A Group is the elements whose font family, as the site ships it, is one given family.
  The Scan also suggests Selector targets from the tags and classes it found.

Selector and Group targets reach elements in open shadow roots, including components added after the page loads.
A Group target finds its family's elements on every page you open.
Where a Selector target and a Group target match the same element, the Selector target wins.

### Adjustments

- `size-adjust`, in percent, works on every Target.
  Typetron sets it on the Assignment's font face.
- Weight (1 to 1000), line height and letter spacing (in `em`) work on Selector and Group targets.

### Saved state

The Panel saves your Candidates and the Active candidate in `localStorage`, per origin.
They survive navigation, reloads and live reloads.
**Clear** deletes all Candidates and Dropped fonts.

## The `shortcut` option

The shortcut makes the next Candidate active.
After the last Candidate, it goes back to Site fonts.

The default is `{ key: "t" }`.
The option has the shape of a `KeyboardEvent`: `key` or `code`, plus any of `altKey`, `ctrlKey`, `metaKey` and `shiftKey`.
A modifier you leave out must be up for the shortcut to match.

```js
eleventyConfig.addPlugin(typetron, { shortcut: { key: "T", shiftKey: true } });
```

Pass `false` to turn the shortcut off:

```js
eleventyConfig.addPlugin(typetron, { shortcut: false });
```

With Typetron on, a shortcut with neither `key` nor `code` throws a `TypeError`.

The Panel ignores the shortcut while focus is in a field, including fields inside open shadow roots.
It listens in the capture phase, so your site's own key handlers can't stop it first.

## Export

**Copy Export** copies CSS that reproduces the Active candidate to your clipboard.
Every Candidate except Site fonts has it.
The CSS contains, in order:

1. One `@font-face` for each font and `size-adjust` the Candidate uses.
   The family is the file name without its extension, numbered when that name is taken.
   Each face has `src` set to the file name, `font-weight: 1 1000`, and `size-adjust` when you set one.
2. A `:root` rule with each Token target's new family.
   Typetron appends the generic family your site's value ended with, such as `serif`.
3. One rule per Selector target with its Adjustments, in the order you added them.
4. A comment for each Group target, and for each Selector target that matched inside open shadow roots.
   Each comment lists where it applied on the current page.
   No document-level selector reaches those elements.

For example:

```css
@font-face {
  font-family: "Literata Regular";
  src: url("Literata Regular.woff");
  font-weight: 1 1000;
  size-adjust: 95%;
}

@font-face {
  font-family: "InterVariable";
  src: url("InterVariable.woff2");
  font-weight: 1 1000;
}

:root {
  --font-serif: "Literata Regular", serif;
}

.meta {
  font-family: "InterVariable";
  font-weight: 450;
}

/*
  Group Georgia: no selector reaches it.
  Where it applied on this page: blockquote, site-card >>> p.lede
  font-family: "InterVariable";
*/
```

After you paste it, fix these by hand:

- Point each `@font-face` `src` at the URL where you host the file.
  The Export only knows the file name.
- For a static font, replace `font-weight: 1 1000` with the font's own weight.
  The browser can then synthesize bold for it.
- Write a selector for each Group comment, or move the declarations into your existing rules.
- For each shadow root comment, add the rule to that component's own styles.
- Typetron applies Selector and Group targets with `!important`, and the Export leaves it out.
  A more specific rule in your site can still win after you paste.

## Live reload

While Typetron is on, live reload reloads the whole page.
The dev server's DOM diffing would delete the Panel and its script on each reload.
So the plugin sets `domDiff: false` on the dev server.
Plugins run after your config, so this overrides your own `domDiff` setting in sessions with `TYPETRON`.
After each reload, the Panel comes back with your saved state.

## Content Security Policy

Typetron never edits your CSP, not even in the dev server.
An edited policy would make the dev page differ from production in the area you test.

Typetron works with a strict policy, including a hash-only `style-src`, as long as your policy allows:

- `script-src 'self'` (the Panel is a script served by your dev server)
- `connect-src 'self'` (the Panel fetches the list of fonts in the folder)
- `font-src 'self'` (Folder fonts load from your own origin; Dropped fonts load from their bytes, with no URL)

Typetron needs no `'unsafe-inline'`.
It applies fonts through constructed stylesheets, which a hash-only `style-src` allows.

## Known limits

- A site rule with `!important` inside a `@layer` beats Typetron's stylesheets.
  On Selector and Group targets, Typetron then sets the declarations inline with `!important` on those elements.
  Token targets have no such fallback, so the site's rule wins.
- Typetron can't reach closed shadow roots.
- Form fields inherit the page's font only when your CSS sets `font: inherit` on them.
  Without it, a Token target can miss them.
  A Selector target that matches a form field always reaches it.
- Children inherit a Selector or Group target's font.
  A Selector target on `.meta` also changes children that set no font of their own.
- The Scan skips pseudo-elements such as `::before`.
- Every face Typetron registers declares `font-weight: 1 1000`.
  A variable font then renders any weight your site or the weight Adjustment asks for.
  A static font (one file, one weight) shows bold text at its only weight, with no synthetic bold.

## Develop

Node 24 (`.nvmrc`) and pnpm through corepack.

```sh
corepack pnpm install
corepack pnpm exec playwright install chromium firefox webkit

corepack pnpm typecheck
corepack pnpm test                         # unit tests (Vitest)
corepack pnpm build                        # lib/: the plugin and the panel
corepack pnpm test:e2e                     # fixture site on Eleventy 4, three browsers
FIXTURE_ELEVENTY=3 corepack pnpm test:e2e  # same on Eleventy 3
corepack pnpm fixture 8090 on              # the fixture by hand, with TYPETRON on
```

The fixture site in `test/fixture/` loads the plugin from `lib/`, so run `build` before `test:e2e` or `fixture`.
It carries the traps the plugin has to live with: a hash-only CSP, font tokens inside `@layer`, a layered `!important`, and components with open and closed shadow roots.

### Contributing

- One branch per issue; `main` only changes through pull requests with CI green.
- [Conventional commits](https://www.conventionalcommits.org/). The `commit-msg` hook (set up by `pnpm install`) checks the subject line.
- Installs come from the lockfile only (`--frozen-lockfile`).

## License

[MIT](LICENSE)
