# eleventy-plugin-typetron

> Work in progress. Not on npm yet.

Try font files you already have on your real Eleventy site, without installing
them anywhere. It runs only in Eleventy's local dev server and only when you
turn it on:

```sh
TYPETRON=~/Downloads/fonts npm start
```

The production build never changes, with or without the plugin installed.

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

The fixture site in `test/fixture/` loads the plugin from `lib/`, so run
`build` before `test:e2e` or `fixture`.

## License

MIT
