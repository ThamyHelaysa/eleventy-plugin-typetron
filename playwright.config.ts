import { defineConfig, devices } from "@playwright/test";

export const servers = { on: "http://localhost:8091", off: "http://localhost:8092" } as const;

const ci = Boolean(process.env.CI);

export default defineConfig({
  testDir: "test/e2e",
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    // Reads the fixture's output folders; no browser needed.
    { name: "output", testMatch: "output.spec.ts" },
    { name: "chromium", testIgnore: "output.spec.ts", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", testIgnore: "output.spec.ts", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", testIgnore: "output.spec.ts", use: { ...devices["Desktop Safari"] } },
  ],
  webServer: [
    { command: "node scripts/serve-fixture.ts 8091 on", url: `${servers.on}/`, reuseExistingServer: false },
    { command: "node scripts/serve-fixture.ts 8092 off", url: `${servers.off}/`, reuseExistingServer: false },
  ],
});
