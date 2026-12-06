import { defineConfig, devices } from "@playwright/test";

export const servers = { on: "http://localhost:8091", off: "http://localhost:8092" } as const;
// TYPETRON on, site under pathPrefix /prefix/. HTTP checks only: the
// fixture's own links don't carry the prefix.
export const prefixed = "http://localhost:8093/prefix";

// No browser needed: they read the output folders or make plain HTTP requests.
const nodeOnly = ["output.spec.ts", "server.spec.ts"];
// Edits a fixture template, which reloads open pages on every fixture server
// (all of them in Eleventy 3): runs alone, after the rest, and launches each
// browser itself.
const liveReload = "live-reload.spec.ts";

const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "test/e2e",
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "node", testMatch: nodeOnly },
    { name: "chromium", testIgnore: [...nodeOnly, liveReload], use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", testIgnore: [...nodeOnly, liveReload], use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", testIgnore: [...nodeOnly, liveReload], use: { ...devices["Desktop Safari"] } },
    { name: "live reload", testMatch: liveReload, dependencies: ["node", "chromium", "firefox", "webkit"] },
  ],
  webServer: [
    { command: "node scripts/serve-fixture.ts 8091 on", url: `${servers.on}/`, reuseExistingServer: false },
    { command: "node scripts/serve-fixture.ts 8092 off", url: `${servers.off}/`, reuseExistingServer: false },
    { command: "node scripts/serve-fixture.ts 8093 prefix", url: `${prefixed}/`, reuseExistingServer: false },
  ],
});
