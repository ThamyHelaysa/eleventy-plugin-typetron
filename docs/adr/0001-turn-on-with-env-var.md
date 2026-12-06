# Turn on with the TYPETRON env var, only in the dev server

Typetron turns on only when Eleventy runs its dev server (`ELEVENTY_RUN_MODE === "serve"`) and `TYPETRON=<folder>` is set. If either is missing, the plugin registers nothing, so a build or `--watch` can never change the output. A `--typetron` CLI flag would read better, but Eleventy's CLI exits on unknown flags (4.0.0-alpha.12 also throws a `ReferenceError` in its error handler), so an env var is the only switch that doesn't need a config edit per session.
