# Apply fonts through constructed stylesheets, not inline styles

Sites with a hash-based CSP (`style-src` with hashes, no `'unsafe-inline'`) block `<style>` elements, including inside shadow roots. Constructed stylesheets (`adoptedStyleSheets`) are not blocked, and they also survive a DOM-diff reload. Token targets go in one constructed sheet on the document (`:root { --font-*: … }`) with no `@layer`, so it beats tokens declared in a layer (Tailwind's `@layer theme`) and reaches components through inheritance. Selector and Group targets go in a shared constructed sheet adopted by the document and by every open shadow root, with a MutationObserver adopting it in new ones.

## Consequences

`!important` inside a `@layer` beats unlayered `!important`, so a site rule like that wins over the sheet. The fallback is inline `!important` on that element through `style.setProperty`, which CSP allows. Closed shadow roots can't be reached at all.
