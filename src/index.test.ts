import { afterEach, describe, expect, test, vi } from "vitest";
import typetron, { fontFolder } from "./index.ts";

const home = "/Users/someone";

describe("fontFolder", () => {
  test("is off outside the dev server, even with TYPETRON", () => {
    for (const mode of ["build", "watch", undefined]) {
      expect(fontFolder({ ELEVENTY_RUN_MODE: mode, TYPETRON: "/fonts" }, home)).toBeNull();
    }
  });

  test("is off in the dev server without TYPETRON", () => {
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve" }, home)).toBeNull();
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "" }, home)).toBeNull();
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "   " }, home)).toBeNull();
  });

  test("expands ~ to the home folder", () => {
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "~" }, home)).toBe(home);
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "~/Downloads/fontes" }, home)).toBe(
      "/Users/someone/Downloads/fontes",
    );
  });

  test("keeps an absolute path and resolves a relative one", () => {
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "/srv/fonts" }, home)).toBe("/srv/fonts");
    expect(fontFolder({ ELEVENTY_RUN_MODE: "serve", TYPETRON: "fonts" }, home)).toBe(
      `${process.cwd()}/fonts`,
    );
  });
});

describe("plugin while off", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** An Eleventy config that records every property the plugin reads. */
  function recordingConfig() {
    const touched: PropertyKey[] = [];
    const config = new Proxy({}, {
      get(_target, key) {
        touched.push(key);
        return () => {};
      },
    });
    return { config, touched };
  }

  test("registers nothing in a build, even with TYPETRON", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "build");
    vi.stubEnv("TYPETRON", "/fonts");
    const { config, touched } = recordingConfig();
    typetron(config);
    expect(touched).toEqual([]);
  });

  test("registers nothing in the dev server without TYPETRON", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", undefined);
    const { config, touched } = recordingConfig();
    typetron(config);
    expect(touched).toEqual([]);
  });
});
