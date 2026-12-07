import { defineConfig, devices } from "@playwright/test";

// E2E_PORT moves the three fixture servers (default 8091, 8092, 8093), so two
// checkouts can run the e2e tests at the same time.
const port = Number(process.env.E2E_PORT ?? 8091);
export const servers = { on: `http://localhost:${port}`, off: `http://localhost:${port + 1}` } as const;
// TYPETRON on, site under pathPrefix /prefix/. HTTP checks only: the
// fixture's own links don't carry the prefix.
export const prefixed = `http://localhost:${port + 2}/prefix`;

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
    { command: `node scripts/serve-fixture.ts ${port} on`, url: `${servers.on}/`, reuseExistingServer: false },
    { command: `node scripts/serve-fixture.ts ${port + 1} off`, url: `${servers.off}/`, reuseExistingServer: false },
    { command: `node scripts/serve-fixture.ts ${port + 2} prefix`, url: `${prefixed}/`, reuseExistingServer: false },
  ],
});
