# Force `domDiff: false` while Typetron is on

With the dev server's default `domDiff: true`, a live reload patches the DOM and deletes the panel element, its script, anything outside `<body>` and the inline `style` on `<html>`. While Typetron is on, the plugin passes `domDiff: false`, so live reload becomes a full reload: the middleware injects the panel again and the state comes back from storage. Plugins run after the user's config, so this wins over the site's own setting, but only in sessions with `TYPETRON`.

## Consequences

During those sessions live reload loses DOM diffing and reloads the whole page. The README says so.
