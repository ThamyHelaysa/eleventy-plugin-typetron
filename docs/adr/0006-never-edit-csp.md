# Never edit the site's CSP

Typetron never rewrites the site's CSP headers or meta tag, not even in the dev server. Everything it does works with `'self'` in `script-src`, `connect-src` and `font-src` and without `'unsafe-inline'`; the README lists what has to be allowed. Rewriting the CSP would let it run on more sites, but the dev page would then differ from production in exactly the area being tested, and it would quietly weaken a security setting the site owner chose.
