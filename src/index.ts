import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";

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

/** Eleventy plugin. Off unless {@link fontFolder} returns a folder. */
export default function typetron(eleventyConfig: object): void {
  void eleventyConfig;
  const folder = fontFolder();
  if (folder === null) return;
  // Passo 1: font routes, injection into the response, `domDiff: false`.
}
