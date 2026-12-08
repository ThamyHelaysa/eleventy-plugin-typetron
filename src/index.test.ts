import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

describe("plugin", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** An Eleventy config that records every property the plugin reads. */
  function recordingConfig() {
    const touched: PropertyKey[] = [];
    const config = new Proxy({} as Parameters<typeof typetron>[0], {
      get(_target, key) {
        touched.push(key);
        return () => {};
      },
    });
    return { config, touched };
  }

  test("registers nothing in a build, even with TYPETRON and a shortcut, valid or not", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "build");
    vi.stubEnv("TYPETRON", "/fonts");
    const { config, touched } = recordingConfig();
    typetron(config);
    typetron(config, { shortcut: { key: "k", ctrlKey: true } });
    typetron(config, { shortcut: {} as never });
    expect(touched).toEqual([]);
  });

  test("turns live reload into a full reload and adds its middleware while on", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", "/fonts");
    const setServerOptions = vi.fn();
    typetron({ setServerOptions });
    expect(setServerOptions).toHaveBeenCalledExactlyOnceWith({
      domDiff: false,
      middleware: [expect.any(Function)],
    });
  });

  /** What the plugin answers for the font list with TYPETRON set to this path. */
  async function fontList(path: string): Promise<{ status: number; body: string }> {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", path);
    const setServerOptions = vi.fn();
    typetron({ setServerOptions });
    const [middleware] = setServerOptions.mock.calls[0]![0].middleware;
    const res = { statusCode: 200, setHeader: vi.fn(), end: vi.fn() };
    const devServer = { options: { pathPrefix: "/" } };
    await middleware.call(devServer, { url: "/__typetron/fonts.json", headers: {} }, res, vi.fn());
    expect(res.end).toHaveBeenCalledOnce();
    return { status: res.statusCode, body: String(res.end.mock.calls[0]![0]) };
  }

  // Eleventy 3's dev server doesn't catch a failing async middleware, and the
  // unhandled rejection would end the process. The Panel shows the answer.
  test("answers 500 when the font folder doesn't exist, saying so, without throwing", async () => {
    expect(await fontList("/no/such/folder")).toEqual({
      status: 500,
      body: "The TYPETRON folder /no/such/folder doesn't exist. Is the path misspelled?",
    });
  });

  test("answers 500 with the reason when the font folder can't be read, without throwing", async () => {
    const folder = await mkdtemp(join(tmpdir(), "typetron-"));
    try {
      const file = join(folder, "not-a-folder.woff2");
      await writeFile(file, "");
      const { status, body } = await fontList(file);
      expect(status).toBe(500);
      expect(body).toBe(`Can't read the TYPETRON folder: ENOTDIR: not a directory, scandir '${file}'`);
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  /** The `shortcut` the Panel reads from a page the plugin served, as the browser decodes it. */
  async function panelShortcut(options?: Parameters<typeof typetron>[1]): Promise<unknown> {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", "/fonts");
    const setServerOptions = vi.fn();
    typetron({ setServerOptions }, options);
    const [middleware] = setServerOptions.mock.calls[0]![0].middleware;
    const folder = await mkdtemp(join(tmpdir(), "typetron-"));
    try {
      const page = join(folder, "index.html");
      await writeFile(page, "<body></body>");
      const res = { statusCode: 0, setHeader: vi.fn(), end: vi.fn() };
      const devServer = {
        options: { pathPrefix: "/" },
        mapUrlToFilePath: () => ({ statusCode: 200, filepath: page }),
      };
      await middleware.call(devServer, { method: "GET", url: "/", headers: {} }, res, vi.fn());
      const attribute = String(res.end.mock.calls[0]![0]).match(/<typetron-panel shortcut="([^"]*)">/)![1]!;
      return JSON.parse(attribute.replaceAll("&quot;", '"').replaceAll("&amp;", "&"));
    } finally {
      await rm(folder, { recursive: true });
    }
  }

  test("passes the default shortcut, t, to the Panel", async () => {
    expect(await panelShortcut()).toEqual({ key: "t" });
  });

  test("passes a custom shortcut to the Panel, quotes included", async () => {
    for (const shortcut of [{ code: "KeyY", altKey: true }, { key: '"', ctrlKey: true }]) {
      expect(await panelShortcut({ shortcut })).toEqual(shortcut);
    }
  });

  test("passes shortcut: false to the Panel, which turns it off", async () => {
    expect(await panelShortcut({ shortcut: false })).toBe(false);
  });

  // Neither would match every key.
  test("rejects a shortcut without key or code while on", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", "/fonts");
    for (const shortcut of [{}, { Key: "t" }, { key: "" }, null]) {
      expect(() => typetron({ setServerOptions: vi.fn() }, { shortcut } as never)).toThrow(/key.*code/);
    }
  });

  test("registers nothing in the dev server without TYPETRON", () => {
    vi.stubEnv("ELEVENTY_RUN_MODE", "serve");
    vi.stubEnv("TYPETRON", undefined);
    const { config, touched } = recordingConfig();
    typetron(config);
    expect(touched).toEqual([]);
  });
});
