import { readdir, readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { extname, isAbsolute, join, resolve } from "node:path";

/**
 * A keyboard shortcut, shaped like the browser's `KeyboardEvent`: `key` or
 * `code`, plus the modifiers that must be held. A modifier not given must be off.
 */
export interface Shortcut {
  key?: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export interface TypetronOptions {
  /** Cycles the Active candidate. `false` turns it off. Default `{ key: "t" }`. */
  shortcut?: Shortcut | false;
}

export interface TypetronEnv {
  ELEVENTY_RUN_MODE?: string | undefined;
  TYPETRON?: string | undefined;
}

/**
 * The font folder to serve, or `null` when the plugin must stay off.
 * Two locks, both required: Eleventy's dev server (`--serve`) and a
 * `TYPETRON=<folder>` variable. A build or `--watch` never turns it on.
 */
export function fontFolder(
  env: TypetronEnv = process.env,
  home: string = homedir(),
): string | null {
  if (env.ELEVENTY_RUN_MODE !== "serve") return null;
  const raw = env.TYPETRON?.trim();
  if (!raw) return null;
  if (raw === "~") return home;
  if (raw.startsWith("~/")) return join(home, raw.slice(2));
  return isAbsolute(raw) ? raw : resolve(raw);
}

const fontTypes = new Map([
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".ttf", "font/ttf"],
  [".otf", "font/otf"],
]);

/** Font files directly in the folder, sorted. No subfolders, no other files. */
async function folderFonts(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && fontTypes.has(extname(entry.name).toLowerCase()))
    .map((entry) => entry.name)
    .sort();
}

/**
 * Eleventy's dev server, which is `this` in every middleware (Eleventy 3 and 4).
 * Its own URL-to-file mapping keeps pathPrefix, index.html and traversal
 * rules identical to the pages it serves itself.
 */
interface DevServer {
  options: { pathPrefix: string; headers?: Record<string, string> };
  mapUrlToFilePath(url: string): { statusCode: number; filepath?: string };
}

/** The decoded path segment, or "" when its encoding is malformed. */
function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return "";
  }
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer): void {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.end(body);
}

/**
 * Sends the HTML page the dev server would send, with the Panel before
 * `</body>`. Read from the output, never written back (ADR-0002). A file
 * without `</body>` (a fragment) is left to the dev server.
 * Returns whether it sent a response.
 */
async function sendWithPanel(
  server: DevServer,
  req: IncomingMessage,
  res: ServerResponse,
  base: string,
  shortcutAttribute: string,
): Promise<boolean> {
  if (req.method !== "GET") return false;
  const match = server.mapUrlToFilePath(req.url ?? "/");
  if (match.statusCode !== 200 || !match.filepath?.endsWith(".html")) return false;
  const html = await readFile(match.filepath, "utf8");
  const bodyEnd = html.lastIndexOf("</body>");
  if (bodyEnd === -1) return false;
  const markup =
    `<typetron-panel shortcut="${shortcutAttribute}"></typetron-panel>` +
    `<script type="module" src="${base}panel.js"></script>`;
  for (const [key, value] of Object.entries(server.options.headers ?? {})) res.setHeader(key, value);
  send(res, 200, "text/html; charset=utf-8", html.slice(0, bodyEnd) + markup + html.slice(bodyEnd));
  return true;
}

/** Why the folder can't be listed, as the Panel shows it. */
function folderProblem(folder: string, error: NodeJS.ErrnoException): string {
  return error.code === "ENOENT"
    ? `The TYPETRON folder ${folder} doesn't exist. Is the path misspelled?`
    : `Can't read the TYPETRON folder: ${error.message}`;
}

/** Answers the `__typetron/` routes and HTML pages. Returns whether it sent a response. */
async function respond(
  server: DevServer,
  req: IncomingMessage,
  res: ServerResponse,
  folder: string,
  panelScript: URL,
  shortcutAttribute: string,
): Promise<boolean> {
  const base = `${server.options.pathPrefix}__typetron/`;
  const { pathname } = new URL(req.url ?? "/", "http://localhost/");
  if (!pathname.startsWith(base)) return sendWithPanel(server, req, res, base, shortcutAttribute);
  const route = pathname.slice(base.length);
  if (route === "fonts.json") {
    const listed = await folderFonts(folder).catch((error: NodeJS.ErrnoException) => error);
    if (listed instanceof Error) send(res, 500, "text/plain; charset=utf-8", folderProblem(folder, listed));
    else send(res, 200, "application/json", JSON.stringify(listed));
  } else if (route === "panel.js") {
    send(res, 200, "text/javascript", await readFile(panelScript));
  } else {
    const name = route.startsWith("fonts/") ? decode(route.slice("fonts/".length)) : "";
    // Only a listed name is served, so `../`, subfolders and other files never are.
    if (name && (await folderFonts(folder)).includes(name)) {
      send(res, 200, fontTypes.get(extname(name).toLowerCase())!, await readFile(join(folder, name)));
    } else {
      send(res, 404, "text/plain; charset=utf-8", "Not found");
    }
  }
  return true;
}

function middleware(folder: string, shortcut: Shortcut | false) {
  const panelScript = new URL("./panel.js", import.meta.url);
  // JSON in a double-quoted attribute.
  const shortcutAttribute = JSON.stringify(shortcut).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  return async function typetronMiddleware(
    this: DevServer,
    req: IncomingMessage,
    res: ServerResponse,
    next: () => void,
  ): Promise<void> {
    try {
      if (await respond(this, req, res, folder, panelScript, shortcutAttribute)) return;
    } catch (error) {
      // Eleventy 3 doesn't catch a failing async middleware: it would end the dev server.
      return send(res, 500, "text/plain; charset=utf-8", String(error));
    }
    next();
  };
}

/** Eleventy plugin. Off unless {@link fontFolder} returns a folder. */
export default function typetron(
  eleventyConfig: { setServerOptions(options: object): void },
  { shortcut = { key: "t" } }: TypetronOptions = {},
): void {
  const folder = fontFolder();
  if (folder === null) return;
  // Without key or code, the Panel would match every key press.
  if (shortcut !== false && !shortcut?.key && !shortcut?.code) {
    throw new TypeError('typetron: `shortcut` needs a `key` or a `code`, or `false` to turn it off.');
  }
  // Full reload: DOM diffing would delete the Panel (ADR-0003). Plugins run
  // after the site's config, so this wins; the middleware list concatenates.
  eleventyConfig.setServerOptions({ domDiff: false, middleware: [middleware(folder, shortcut)] });
}
