// A small site with the traps the plugin has to live with (see the spike in
// the project notes): a hash-only CSP in a meta tag, like the v2-blog; font
// tokens inside @layer theme; a !important rule inside @layer app; a custom
// element with an open shadow root and one with a closed shadow root; its own
// dev-server middleware.
import { createHash } from "node:crypto";
import typetron from "../../lib/index.js";

export default function (eleventyConfig) {
  // The prefix server sets a custom shortcut, to check the option reaches the Panel.
  const shortcut = process.env.FIXTURE_SHORTCUT;
  eleventyConfig.addPlugin(typetron, shortcut ? { shortcut: JSON.parse(shortcut) } : {});
  eleventyConfig.addFilter(
    "cspHash",
    (raw) => `'sha256-${createHash("sha256").update(raw).digest("base64")}'`,
  );
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
  // The site's own dev-server middleware, which has to keep running.
  eleventyConfig.setServerOptions({
    middleware: [
      (req, res, next) => {
        res.setHeader("x-fixture-middleware", "ran");
        next();
      },
    ],
  });
}

export const config = {
  dir: { input: "src", includes: "_includes" },
  markdownTemplateEngine: "njk",
  htmlTemplateEngine: "njk",
};
