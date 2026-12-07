// Serves test/fixture with Eleventy's dev server, for Playwright and by hand.
//
//   node scripts/serve-fixture.ts <port> <on|off|prefix>
//
// on:     TYPETRON points at test/fixture/fonts.
// off:    TYPETRON is removed, even if your shell has it.
// prefix: like on, with the site under pathPrefix /prefix/ and a custom
//         shortcut (Alt + the Y key).
// FIXTURE_ELEVENTY=3 runs Eleventy 3 (the @11ty/eleventy-v3 alias);
// otherwise Eleventy 4. Each mode writes to its own output folder
// (_site-on, _site-off, _site-prefix), emptied first, so the output check in
// the e2e tests only ever sees files from this session.
//
// Needs `pnpm build` first: the fixture loads the plugin from lib/.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const [port, mode] = process.argv.slice(2);
if (!port || (mode !== "on" && mode !== "off" && mode !== "prefix")) {
  console.error("usage: node scripts/serve-fixture.ts <port> <on|off|prefix>");
  process.exit(2);
}

const fixture = fileURLToPath(new URL("../test/fixture/", import.meta.url));
const eleventy = process.env.FIXTURE_ELEVENTY === "3" ? "@11ty/eleventy-v3" : "@11ty/eleventy";
const cmd = fileURLToPath(new URL(`../node_modules/${eleventy}/cmd.cjs`, import.meta.url));
const output = `_site-${mode}`;

rmSync(join(fixture, output), { recursive: true, force: true });

const env = { ...process.env };
delete env.TYPETRON;
if (mode !== "off") env.TYPETRON = join(fixture, "fonts");
if (mode === "prefix") env.FIXTURE_SHORTCUT = JSON.stringify({ code: "KeyY", altKey: true });

const args = ["--config=eleventy.config.js", `--output=${output}`, "--serve", `--port=${port}`, "--incremental"];
if (mode === "prefix") args.push("--pathprefix=/prefix/");

const child = spawn(
  process.execPath,
  [cmd, ...args],
  { cwd: fixture, env, stdio: "inherit" },
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
