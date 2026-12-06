# Load Dropped fonts from an ArrayBuffer, not a blob: or data: URL

A Dropped font is loaded with `new FontFace(name, arrayBuffer)` and kept in IndexedDB. Under `font-src 'self'`, `blob:` and `data:` URLs are blocked; an ArrayBuffer isn't a URL, so it loads without any CSP change. Confirmed in Chrome during the spike; Firefox and WebKit are still to be confirmed by the e2e tests for Dropped fonts.
