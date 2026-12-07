# eleventy-plugin-typetron

[![CI](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/actions/workflows/ci.yml/badge.svg)](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/actions/workflows/ci.yml)

Try font files you already have on your real Eleventy site, before you commit
to any of them. No installing fonts on your system, no copying them into your
repo, no change to your production build.

> **Status: work in progress** tracked in [issues](https://github.com/ThamyHelaysa/eleventy-plugin-typetron/issues). Not on npm yet.

## Why

Choosing a typeface can be a burden when you have to manually import/install and test various sizes and weights on your site just to decide later: "well, I might just move on to another one".

Typetron renders a panel that helps with comparing (and seeing in action before committing to it) fonts in your site faster without having to install or build anything. You point it at a folder of font files, pick the fonts you want for headings and body text (or for specific tags and classes), switch between candidates, and browse the whole site with them. When you've decided, you export the CSS.

## How it will work

```sh
TYPETRON=~/Downloads/fonts npm start
```

- **Turn it on.** To start with Typetron you must first: get your Eleventy site running its dev server (`--serve`), and the `TYPETRON` variable pointing at a folder of your choice.
- **Nothing is written to your output.** The panel is added to each page in the dev server's response, never to the files in your output folder.
- **Your fonts stay where they are.** The dev server serves `.woff2`, `.woff`, `.ttf` and `.otf` files from that one folder, under `/__typetron/`. You can also drag a font file onto the panel, or pick one with its file picker; it's kept in your browser (IndexedDB) until you clear it.
- **Live reload becomes a full reload** while Typetron is on: the plugin turns off the dev server's DOM diffing (`domDiff: false`), which would remove the panel.
- **Your choices are persisted** across pages and reloads until you clear them.

Planned for v1: fonts for headings and body through your CSS custom properties,
fonts for specific tags, classes or groups found by scanning the page (shadow
DOM included), switching between candidates with a shortcut, fine-tuning
(weight, `size-adjust`, line height, spacing) and exporting the CSS.

## Requirements

- Eleventy 3, or 4.0.0-alpha.12 and later
- Node 22 or later

## Content Security Policy

Typetron never edits your CSP. It works with a strict one, including hash-only `style-src`, as long as your policy allows:

- `script-src 'self'` (the panel is a script served by your dev server)
- `connect-src 'self'` (the panel fetches the list of fonts in the folder)
- `font-src 'self'` (fonts from the folder load from your own origin; dropped files load from their bytes, with no URL at all)

No `'unsafe-inline'` is needed for styles.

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

The fixture site in `test/fixture/` loads the plugin from `lib/`, so run `build` before `test:e2e` or `fixture`. It carries the traps the plugin has to live with: a hash-only CSP, font tokens inside `@layer`, a layered `!important`, and components with open and closed shadow roots.

### Contributing

- One branch per issue; `main` only changes through pull requests with CI green.
- [Conventional commits](https://www.conventionalcommits.org/). The `commit-msg` hook (set up by `pnpm install`) checks the subject line.
- Installs come from the lockfile only (`--frozen-lockfile`).

## License

[MIT](LICENSE)
