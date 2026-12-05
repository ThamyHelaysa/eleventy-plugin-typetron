import type { Page } from "@playwright/test";

declare global {
  interface Window {
    __cspViolations: string[];
  }
}

/**
 * Starts recording CSP violations on this page (before any of its scripts
 * run). Returns a reader with one line per violation:
 * "<directive> <blocked URI>".
 */
export async function recordCspViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push(`${event.effectiveDirective} ${event.blockedURI}`);
    });
  });
  return () => page.evaluate(() => window.__cspViolations);
}

/** Waits until the fixture's custom elements are defined and rendered. */
export async function componentsReady(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      customElements.get("fixture-card") !== undefined &&
      [...document.querySelectorAll("fixture-card")].every((card) => card.shadowRoot?.childElementCount),
  );
}
