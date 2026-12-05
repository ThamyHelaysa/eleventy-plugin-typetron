// A small site with the traps the plugin has to live with (see the spike in
// the project notes): a hash-only CSP in a meta tag, like the v2-blog; font
// tokens inside @layer theme; a !important rule inside @layer app; a custom
// element with an open shadow root and one with a closed shadow root.
import { createHash } from "node:crypto";
import typetron from "../../lib/index.js";

export default function (eleventyConfig) {
  eleventyConfig.addPlugin(typetron);
  eleventyConfig.addFilter(
    "cspHash",
    (raw) => `'sha256-${createHash("sha256").update(raw).digest("base64")}'`,
  );
  eleventyConfig.addPassthroughCopy({ "src/assets": "assets" });
}

export const config = {
  dir: { input: "src", includes: "_includes" },
  markdownTemplateEngine: "njk",
  htmlTemplateEngine: "njk",
};
