// The Panel, running in the browser. esbuild bundles it into lib/panel.js,
// which the plugin serves at __typetron/panel.js.
import type { Shortcut } from "../index.ts";
import { exportCss, type PageFacts } from "./export.ts";

declare global {
  // Missing from TypeScript's DOM types; Chrome, Firefox and Safari have it.
  interface FontFaceDescriptors {
    sizeAdjust?: string;
  }
  interface FontFace {
    sizeAdjust: string;
  }
}

// The Panel's own look, in its shadow root: the site's CSS can't reach in and
// this can't leak out. `all: initial` drops what the host would inherit, and
// `!important` here beats even an `!important` rule from outside, like a
// Selector target `*`.
const panelSheet = new CSSStyleSheet();
panelSheet.replaceSync(`
  :host {
    all: initial !important; position: fixed !important; right: 1rem !important; bottom: 1rem !important;
    z-index: 2147483647 !important;
  }
  section {
    display: grid; gap: 0.5rem; padding: 0.75rem; max-width: 20rem; max-height: calc(100vh - 2rem); overflow: auto; box-sizing: border-box;
    font: 13px/1.4 system-ui, sans-serif; color: #111; background: #fff;
    border: 1px solid #888; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
  }
  h2 { margin: 0; font: inherit; font-weight: 600; }
  p { margin: 0; }
  [role="alert"] { color: #b00020; }
  [role="alert"]:empty { display: none; }
  div, form { display: grid; gap: 0.5rem; }
  label { display: grid; gap: 0.25rem; }
  input, select, button { font: inherit; }
  [role="group"] { display: flex; flex-wrap: wrap; gap: 0.25rem; }
  [aria-pressed="true"] { font-weight: 600; }
  .target { grid-template-columns: 1fr auto; align-items: end; }
  .export { display: flex; align-items: center; }
  input[type="number"] { width: 5em; }
`);

/** The Token targets: the site's font tokens it gives a value on the root element, with that value. */
function siteTokens(): Record<string, string> {
  const root = getComputedStyle(document.documentElement);
  return Object.fromEntries(
    ["--font-sans", "--font-serif", "--font-mono"]
      .map((token) => [token, root.getPropertyValue(token).trim()])
      .filter(([, value]) => value),
  );
}

/** The Folder fonts, from the font list route next to this script. Throws the server's reason when it can't list them. */
async function folderFonts(): Promise<string[]> {
  const response = await fetch(new URL("fonts.json", import.meta.url));
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

// The spec's Candidate shape: Site fonts first, then Candidates holding
// Assignments. Target and font are tagged, so new kinds fit in without a
// migration.
/** A Group target holds its Group's family, as the browser serializes it. */
export type Target = { token: string } | { selector: string } | { group: string };
type Font = { folder: string } | { dropped: string };
export interface Assignment {
  target: Target;
  font: Font;
  /** The face's size-adjust, in percent. */
  sizeAdjust?: number;
  // Declarations in a Selector or Group target's rule, so only on those.
  /** 1 to 1000. */
  weight?: number;
  /** A unitless number. */
  lineHeight?: number;
  /** In em. */
  letterSpacing?: number;
}
export interface Candidate {
  name: string;
  assignments: Assignment[];
  /** The Selector targets in the order they were added, with or without an Assignment. */
  selectors?: string[];
  /** The Group targets' families, likewise. */
  groups?: string[];
}

/** A Target's name in the Panel. */
function targetName(target: Target): string {
  return "token" in target ? target.token : "selector" in target ? target.selector : target.group;
}

/**
 * The rule selector for a Group's marked elements. No specificity, so a
 * Selector target wins over a Group target where both match.
 */
function groupSelector(family: string): string {
  return `:where([data-typetron="${CSS.escape(family)}"])`;
}
interface State {
  candidates: Candidate[];
  active: number;
}

function freshState(): State {
  return {
    candidates: [
      { name: "Site fonts", assignments: [] },
      { name: "Candidate 1", assignments: [] },
    ],
    active: 1,
  };
}

// Saved per origin, so it survives navigation, reload and live reload.
const storageKey = "typetron";

/**
 * A font's name in the Panel, also its value in a font list. A Dropped font's
 * can't clash with a Folder font's, which ends in a font extension.
 */
function fontName(font: Font): string {
  return "folder" in font ? font.folder : `${font.dropped} (dropped)`;
}

/** The font a font list's value names. */
function fontFrom(value: string): Font {
  const dropped = /^(.*) \(dropped\)$/.exec(value)?.[1];
  return dropped ? { dropped } : { folder: value };
}

/** The saved state, or a fresh one when there's none or it can't be read. */
function loadState(): State {
  try {
    const state = JSON.parse(localStorage.getItem(storageKey) ?? "null");
    if (Array.isArray(state?.candidates?.[state.active]?.assignments)) return state;
  } catch {
    // Not JSON: start over.
  }
  return freshState();
}

/** Resolves with a request's result. */
function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** The database keeping each Dropped font's bytes under its file name, per origin (ADR-0005). */
function fontDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open("typetron");
  request.onupgradeneeded = () => request.result.createObjectStore("fonts");
  return settled(request);
}

// Token targets go in one constructed sheet on the document, `:root` only,
// with no layer. Selector and Group targets go in one sheet shared by the
// document and every open shadow root (ADR-0004).
const tokenSheet = new CSSStyleSheet();
const selectorSheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, tokenSheet, selectorSheet];
/** The applied faces, by family and size-adjust, with the source each was made from. */
let faces = new Map<string, { from: string | ArrayBuffer; face: FontFace }>();
/** Counts applies, so one a newer apply has overtaken doesn't swap anything in. */
let applies = 0;

/** A node's elements, and those in open shadow roots under them; never the Panel. */
function elementsUnder(node: Document | ShadowRoot | Element): Element[] {
  const elements = [...(node instanceof Element ? [node] : []), ...node.querySelectorAll("*")];
  return elements.flatMap((element) =>
    element instanceof TypetronPanel
      ? []
      : [element, ...(element.shadowRoot ? elementsUnder(element.shadowRoot) : [])],
  );
}

// Only childList: attributes would see the inline fallback's own changes.
const observer = new MutationObserver((records) => {
  for (const record of records) {
    for (const node of record.addedNodes) if (node instanceof Element) reach(node);
  }
});

/**
 * Adopts the Selector sheet in the open shadow roots under a node, now and as
 * they appear, and forces its rules where the site's beat them.
 */
function reach(node: Document | Element): void {
  for (const element of elementsUnder(node)) {
    const { shadowRoot } = element;
    if (shadowRoot) {
      observer.observe(shadowRoot, { childList: true, subtree: true });
      if (!shadowRoot.adoptedStyleSheets.includes(selectorSheet)) {
        shadowRoot.adoptedStyleSheets = [...shadowRoot.adoptedStyleSheets, selectorSheet];
      }
    }
    // Defining a custom element can attach its shadow root with no mutation to see.
    if (element.matches(":not(:defined)")) customElements.whenDefined(element.localName).then(() => reach(element));
  }
  mark(node);
}

/**
 * Marks each element under a node with its font family as the site ships it,
 * measured with Typetron's sheets and inline fallback off, for Group rules to
 * target. Then forces the Selector sheet under it again.
 */
function mark(node: Document | Element): void {
  // Children inherit the fallback's inline values, so it goes while measuring,
  // and then the whole page needs forcing again, not only this node.
  const released = forced.size > 0;
  release();
  tokenSheet.disabled = selectorSheet.disabled = true;
  const elements = elementsUnder(node);
  // All read before any write, so the browser computes styles once.
  const families = elements.map((element) => getComputedStyle(element).fontFamily);
  tokenSheet.disabled = selectorSheet.disabled = false;
  elements.forEach((element, index) => element.setAttribute("data-typetron", families[index]!));
  force(released ? document : node);
}

/** The page's content: the elements under body, in open shadow roots too, but no scripts and the like. */
function contentElements(): Element[] {
  return elementsUnder(document.body).filter((element) => !element.matches("script, style, template, noscript"));
}

/** The Scan: the page's Groups and its tags and classes, in the order they first appear. */
function scanPage(): { groups: string[]; selectors: string[] } {
  mark(document);
  const groups = new Set<string>();
  const selectors = new Set<string>();
  for (const element of contentElements()) {
    groups.add(element.getAttribute("data-typetron")!);
    selectors.add(element.localName);
    for (const name of element.classList) selectors.add(`.${CSS.escape(name)}`);
  }
  return { groups: [...groups], selectors: [...selectors] };
}

/** An element as the Export names it: its tag and classes, after the hosts of the shadow roots it's in. */
function describe(element: Element): string {
  const root = element.getRootNode();
  const name = element.localName + [...element.classList].map((item) => `.${CSS.escape(item)}`).join("");
  return root instanceof ShadowRoot ? `${describe(root.host)} >>> ${name}` : name;
}

/**
 * What the Export needs from this page: the site's token values, where each
 * Group target applied, and where each Selector target matched inside open
 * shadow roots.
 */
function pageFacts(candidate: Candidate, tokens: Record<string, string>): PageFacts {
  const elements = contentElements();
  const where = (applies: (element: Element) => boolean): string[] => [
    ...new Set(elements.filter(applies).map(describe)),
  ];
  return {
    tokens,
    groups: Object.fromEntries(
      (candidate.groups ?? []).map((family) => [
        family,
        where((element) => element.getAttribute("data-typetron") === family),
      ]),
    ),
    shadows: Object.fromEntries(
      (candidate.selectors ?? []).map((selector) => [
        selector,
        where((element) => element.getRootNode() instanceof ShadowRoot && element.matches(selector)),
      ]),
    ),
  };
}

// The elements the inline fallback changed, with the inline values the site
// had on them, to put back.
const forced = new Map<HTMLElement | SVGElement, (readonly [name: string, value: string, priority: string])[]>();
const forcedProperties = ["font-family", "font-weight", "line-height", "letter-spacing"];

/**
 * Where the site's `!important` inside a layer still beats the Selector sheet,
 * sets that rule's declarations inline, `!important`, which wins (ADR-0004).
 */
function force(node: Document | Element): void {
  const rules = [...selectorSheet.cssRules] as CSSStyleRule[];
  const families = new Set(rules.map((rule) => rule.style.fontFamily));
  for (const element of elementsUnder(node)) {
    if (!(element instanceof HTMLElement || element instanceof SVGElement)) continue;
    const { style } = element;
    for (const rule of rules) {
      // Another of the sheet's own rules winning is fine.
      if (!element.matches(rule.selectorText) || families.has(getComputedStyle(element).fontFamily)) continue;
      if (!forced.has(element)) {
        forced.set(
          element,
          forcedProperties.map((name) => [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const),
        );
      }
      for (const name of rule.style) style.setProperty(name, rule.style.getPropertyValue(name), "important");
    }
  }
}

/** Puts back the site's own inline values wherever the fallback changed them. */
function release(): void {
  for (const [element, values] of forced) {
    for (const [name, value, priority] of values) element.style.setProperty(name, value, priority);
    if (!element.getAttribute("style")) element.removeAttribute("style");
  }
  forced.clear();
}

/** A font's source for a FontFace, or nothing when the font isn't there. */
function source(font: Font, fonts: string[], dropped: Map<string, ArrayBuffer>): string | ArrayBuffer | undefined {
  // ADR-0005: a Dropped font's bytes as they are; a blob: or data: URL would break the site's font-src.
  if ("dropped" in font) return dropped.get(font.dropped);
  if (fonts.includes(font.folder)) return `url("${new URL(`fonts/${encodeURIComponent(font.folder)}`, import.meta.url)}")`;
}

/**
 * Applies the Active candidate's Assignments to the page once their faces
 * have loaded, so text never shows without its face. One whose font isn't
 * there is skipped, but stays in the state.
 */
async function apply(state: State, fonts: string[], dropped: Map<string, ArrayBuffer>): Promise<void> {
  const run = ++applies;
  const candidate = state.candidates[state.active]!;
  const next: typeof faces = new Map();
  let declarations = "";
  const rules = new Map<string, Record<string, string>>();
  for (const { target, font, sizeAdjust = 100, weight, lineHeight, letterSpacing } of candidate.assignments) {
    const from = source(font, fonts, dropped);
    if (!from) continue;
    // Each Assignment loads its own face, under its own name, so one font
    // can carry a different size-adjust on two Targets.
    const family = `${fontName(font)} (${targetName(target)})`;
    const key = `${family} ${sizeAdjust}`;
    const kept = faces.get(key);
    // A Dropped font replaced under the same name is a new source. A face that
    // failed is kept too: Firefox won't fetch its URL again in this page.
    const face =
      kept?.from === from
        ? kept.face
        : // A face's weight defaults to 400, and browsers clamp a variable
          // font's weight to it. The full range lets the site's weights and
          // the weight Adjustment reach any weight the font has, but a static
          // font then gets no synthetic bold.
          new FontFace(family, from, { sizeAdjust: `${sizeAdjust}%`, weight: "1 1000" });
    next.set(key, { from, face });
    // CSS.escape's escapes hold in a string too, so quotes, backslashes and
    // newlines in a selector or a file name stay text.
    const value = `"${CSS.escape(family)}"`;
    if ("token" in target) declarations += `${target.token}: ${value}; `;
    else {
      rules.set("selector" in target ? target.selector : groupSelector(target.group), {
        "font-family": value,
        "font-weight": String(weight ?? ""),
        "line-height": String(lineHeight ?? ""),
        "letter-spacing": letterSpacing === undefined ? "" : `${letterSpacing}em`,
      });
    }
  }
  // Loaded outside document.fonts, so a face that hasn't loaded is never
  // the one the page uses. One that fails leaves its text on the fallback.
  await Promise.allSettled([...next.values()].map(({ face }) => face.load()));
  if (run !== applies) return;
  // From here on synchronous: the page never paints a half-done swap.
  release();
  for (const { face } of faces.values()) document.fonts.delete(face);
  for (const { face } of next.values()) document.fonts.add(face);
  faces = next;
  tokenSheet.replaceSync(`:root { ${declarations}}`);
  // Group rules first, then Selector rules, each in the order they were
  // added, so editing one never changes which of two equally specific rules
  // wins.
  selectorSheet.replaceSync("");
  for (const selector of [...(candidate.groups ?? []).map(groupSelector), ...(candidate.selectors ?? [])]) {
    const rule = rules.get(selector);
    if (!rule) continue;
    const index = selectorSheet.insertRule(`${selector} {}`, selectorSheet.cssRules.length);
    const { style } = selectorSheet.cssRules[index] as CSSStyleRule;
    // An empty value sets nothing.
    for (const [name, value] of Object.entries(rule)) style.setProperty(name, value, "important");
  }
  force(document);
}

/** Whether text is a selector that stays one rule in the Selector sheet. */
function validSelector(selector: string): boolean {
  try {
    document.createDocumentFragment().querySelector(selector);
    // querySelector lets through an open comment or a trailing backslash,
    // which would swallow the rest of the rule.
    new CSSStyleSheet().insertRule(`${selector} {}`);
    return true;
  } catch {
    return false;
  }
}

function option(value: string, text = value): HTMLOptionElement {
  const element = document.createElement("option");
  element.value = value;
  element.textContent = text;
  return element;
}

const modifiers = ["altKey", "ctrlKey", "metaKey", "shiftKey"] as const;

/** Whether a key press is the shortcut: a modifier it doesn't name must be off. */
function matches(event: KeyboardEvent, shortcut: Shortcut): boolean {
  return (
    (shortcut.key ?? event.key) === event.key &&
    (shortcut.code ?? event.code) === event.code &&
    modifiers.every((modifier) => event[modifier] === Boolean(shortcut[modifier]))
  );
}

/** Whether a key press lands in a field, looking into open shadow roots. */
function typing(event: KeyboardEvent): boolean {
  const target = event.composedPath()[0];
  return (
    target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/** A Candidate's name as the Panel shows it: never empty, so its button keeps a name. */
function title(name: string): string {
  return name.trim() || "(unnamed)";
}

function button(text: string, focus: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  element.type = "button";
  element.textContent = text;
  element.dataset.focus = focus;
  element.addEventListener("click", onClick);
  return element;
}

class TypetronPanel extends HTMLElement {
  async connectedCallback(): Promise<void> {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [panelSheet];
    const section = document.createElement("section");
    section.setAttribute("aria-label", "Typetron");
    const heading = document.createElement("h2");
    heading.textContent = "Typetron";
    // Outside the part render() rebuilds, so a report is announced once.
    const report = document.createElement("p");
    report.setAttribute("role", "alert");
    section.append(heading, report);
    root.append(section);

    let state = loadState();
    // A wrong TYPETRON folder leaves the Panel working, with Dropped fonts only.
    const unlisted = (error: Error): string[] => {
      // Its own alert, so a drop's report doesn't replace it.
      const problem = document.createElement("p");
      problem.setAttribute("role", "alert");
      problem.textContent = error.message;
      heading.after(problem);
      return [];
    };
    const [fonts, database] = await Promise.all([folderFonts().catch(unlisted), fontDatabase()]);
    // All Dropped fonts' bytes, read once so applying never waits on the database.
    const saved = database.transaction("fonts").objectStore("fonts");
    const [names, bytes] = await Promise.all([settled(saved.getAllKeys()), settled(saved.getAll())]);
    const dropped = new Map(names.map((name, index): [string, ArrayBuffer] => [String(name), bytes[index]]));
    /** Changes the Dropped fonts' store; resolves once the change is committed. */
    const write = (change: (store: IDBObjectStore) => void): Promise<void> =>
      new Promise((resolve, reject) => {
        const transaction = database.transaction("fonts", "readwrite");
        change(transaction.objectStore("fonts"));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
    const tokens = siteTokens();
    const store = (): void => localStorage.setItem(storageKey, JSON.stringify(state));
    const save = (): void => {
      store();
      void apply(state, fonts, dropped);
    };

    const control = (target: Target): HTMLDivElement => {
      const name = targetName(target);
      const same = (assignment: Assignment): boolean => JSON.stringify(assignment.target) === JSON.stringify(target);
      const candidate = state.candidates[state.active]!;
      const select = document.createElement("select");
      select.dataset.focus = name;
      select.append(
        option("", "Site font"),
        ...fonts.map((font) => option(font)),
        ...[...dropped.keys()].map((file) => option(fontName({ dropped: file }))),
      );
      const assigned = candidate.assignments.find(same);
      if (assigned && !source(assigned.font, fonts, dropped)) {
        select.append(option(fontName(assigned.font), `${fontName(assigned.font)} (missing)`));
      }
      select.value = assigned ? fontName(assigned.font) : "";
      const adjustments = [
        { key: "sizeAdjust", label: "size-adjust %", min: "1", placeholder: "100" },
        ...(!("token" in target)
          ? ([
              { key: "weight", label: "weight", min: "1", max: "1000" },
              { key: "lineHeight", label: "line height", min: "0" },
              { key: "letterSpacing", label: "letter spacing em" },
            ] as const)
          : []),
      ] as const;
      // Nothing to adjust until there's a font.
      const fields = adjustments.map(({ key, label, ...limits }) => {
        const input = Object.assign(document.createElement("input"), { type: "number", step: "any", ...limits });
        input.dataset.focus = `${name} ${label}`;
        input.setAttribute("aria-label", `${name} ${label}`);
        input.value = String(assigned?.[key] ?? "");
        input.disabled = !assigned;
        const wrapper = document.createElement("label");
        wrapper.append(label, input);
        return { key, input, wrapper };
      });

      const row = document.createElement("div");
      row.className = "target";
      const fontLabel = document.createElement("label");
      fontLabel.append(name, select);
      row.append(fontLabel, ...fields.map(({ wrapper }) => wrapper));
      row.addEventListener("input", () => {
        const others = candidate.assignments.filter((assignment) => !same(assignment));
        const values = fields
          .filter(({ input }) => input.value && input.validity.valid)
          .map(({ key, input }) => [key, input.valueAsNumber]);
        const font = fontFrom(select.value);
        candidate.assignments = select.value
          ? [...others, { target, font, ...Object.fromEntries(values) }]
          : others;
        for (const { input } of fields) input.disabled = !select.value;
        save();
      });
      if (!("token" in target)) {
        const list = "selector" in target ? "selectors" : "groups";
        const remover = button("Remove", `remove ${name}`, () => {
          candidate[list] = candidate[list]?.filter((item) => item !== name);
          candidate.assignments = candidate.assignments.filter((assignment) => !same(assignment));
          save();
          render("selector" in target ? "selector" : "scan");
        });
        remover.setAttribute("aria-label", `Remove ${name}`);
        row.append(remover);
      }
      return row;
    };

    const add = (): void => {
      let number = state.candidates.length;
      while (state.candidates.some((candidate) => candidate.name === `Candidate ${number}`)) number++;
      state.candidates.push({ name: `Candidate ${number}`, assignments: [] });
      state.active = state.candidates.length - 1;
      save();
      render("name");
    };
    const remove = (): void => {
      state.candidates.splice(state.active, 1);
      state.active -= 1;
      save();
      render(`candidate ${state.active}`);
    };
    const activate = (index: number): void => {
      state.active = index;
      save();
      render();
    };
    const nameField = (): HTMLLabelElement => {
      const input = document.createElement("input");
      input.dataset.focus = "name";
      input.value = state.candidates[state.active]!.name;
      input.addEventListener("input", () => {
        state.candidates[state.active]!.name = input.value;
        store();
        root.querySelector(`[data-focus="candidate ${state.active}"]`)!.textContent = title(input.value);
      });
      const label = document.createElement("label");
      label.append("Name", input);
      return label;
    };
    const selectorField = (): HTMLFormElement => {
      const input = document.createElement("input");
      input.dataset.focus = "selector";
      const label = document.createElement("label");
      label.append("Selector", input);
      const adder = document.createElement("button");
      adder.textContent = "Add selector";
      adder.dataset.focus = "add selector";
      const error = document.createElement("p");
      error.id = "selector-error";
      error.setAttribute("role", "alert");
      input.setAttribute("aria-describedby", error.id);
      const form = document.createElement("form");
      form.append(label, adder, error);
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        const selector = input.value.trim();
        if (!validSelector(selector)) {
          input.setAttribute("aria-invalid", "true");
          error.textContent = `"${selector}" is not a valid selector.`;
          return;
        }
        addTarget("selectors", selector, "selector");
      });
      return form;
    };
    /** Adds a Selector or Group target to the Active candidate, once. */
    const addTarget = (list: "selectors" | "groups", item: string, focus?: string): void => {
      const candidate = state.candidates[state.active]!;
      candidate[list] = [...new Set([...(candidate[list] ?? []), item])];
      store();
      render(focus);
    };
    // The last Scan's findings: facts about this page, not saved.
    let found: ReturnType<typeof scanPage> | undefined;
    /** One button per Scan finding, each adding it as a Target. */
    const findings = (label: string, list: "selectors" | "groups", items: string[]): HTMLDivElement => {
      const buttons = document.createElement("div");
      buttons.setAttribute("role", "group");
      buttons.setAttribute("aria-label", label);
      buttons.append(...items.map((item) => button(`Add ${item}`, `${label} ${item}`, () => addTarget(list, item))));
      return buttons;
    };
    const scanControls = (): HTMLElement[] => [
      button("Scan page", "scan", () => {
        found = scanPage();
        render();
      }),
      ...(found
        ? [findings("Groups", "groups", found.groups), findings("Suggested selectors", "selectors", found.selectors)]
        : []),
    ];
    /** Copies the Active candidate's Export, and says whether it worked. */
    const exporter = (): HTMLDivElement => {
      const status = document.createElement("p");
      status.setAttribute("role", "status");
      // writeText is called before the first await, so within the click, as Safari needs.
      const copy = button("Copy Export", "export", async () => {
        const candidate = state.candidates[state.active]!;
        try {
          await navigator.clipboard.writeText(exportCss(candidate, pageFacts(candidate, tokens)));
          status.textContent = "Copied.";
        } catch (error) {
          status.textContent = `Couldn't copy: ${(error as Error).message}`;
        }
      });
      const row = document.createElement("div");
      row.className = "export";
      row.append(copy, status);
      return row;
    };
    const clear = async (): Promise<void> => {
      localStorage.removeItem(storageKey);
      // clear(), not deleteDatabase: that waits for this open connection to close.
      await write((store) => store.clear());
      dropped.clear();
      state = freshState();
      void apply(state, fonts, dropped);
      render();
    };
    // Same name as a Dropped font already there: the new file replaces it.
    const addFonts = async (files: File[]): Promise<void> => {
      const problems: string[] = [];
      for (const file of files) {
        if (!/\.(woff2|woff|ttf|otf)$/i.test(file.name)) {
          problems.push(`${file.name} isn't a .woff2, .woff, .ttf or .otf file.`);
          continue;
        }
        const fileBytes = await file.arrayBuffer();
        try {
          await new FontFace("Typetron check", fileBytes).load();
        } catch {
          problems.push(`${file.name} doesn't load as a font.`);
          continue;
        }
        await write((store) => store.put(fileBytes, file.name));
        dropped.set(file.name, fileBytes);
      }
      report.textContent = problems.join(" ");
      void apply(state, fonts, dropped);
      render();
    };
    const picker = (): HTMLLabelElement => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = ".woff2,.woff,.ttf,.otf";
      input.multiple = true;
      input.dataset.focus = "add fonts";
      input.addEventListener("change", () => addFonts([...input.files!]));
      const label = document.createElement("label");
      label.append("Add font files", input);
      return label;
    };

    // Rebuilt on every change of Candidate; focus stays on the same control.
    const body = document.createElement("div");
    section.append(body);
    const render = (focus = (root.activeElement as HTMLElement | null)?.dataset.focus): void => {
      const list = document.createElement("div");
      list.setAttribute("role", "group");
      list.setAttribute("aria-label", "Candidates");
      list.append(
        ...state.candidates.map((candidate, index) => {
          const candidateButton = button(title(candidate.name), `candidate ${index}`, () => activate(index));
          candidateButton.setAttribute("aria-pressed", String(index === state.active));
          return candidateButton;
        }),
      );
      // Site fonts has no Assignments and can't be removed.
      const remover = button("Remove candidate", "remove", remove);
      const { selectors = [], groups = [] } = state.candidates[state.active]!;
      const controls =
        state.active === 0
          ? []
          : [
              nameField(),
              remover,
              ...Object.keys(tokens).map((token) => control({ token })),
              selectorField(),
              ...selectors.map((selector) => control({ selector })),
              ...groups.map((group) => control({ group })),
              ...scanControls(),
              exporter(),
            ];
      const adder = button("Add candidate", "add", add);
      body.replaceChildren(list, adder, ...controls, picker(), button("Clear", "clear", clear));
      // Not a [data-focus="…"] query: a selector in it can hold quotes.
      const focused = [...root.querySelectorAll<HTMLElement>("[data-focus]")].find(
        (element) => element.dataset.focus === focus,
      );
      focused?.focus();
      if (focused instanceof HTMLInputElement) focused.select();
    };
    render();
    // Shadow roots adopt the Selector sheet first, or apply would force
    // inline what the sheet alone wins.
    observer.observe(document, { childList: true, subtree: true });
    reach(document);
    void apply(state, fonts, dropped);

    // Only the Panel is a drop zone: cancelling dragenter and dragover lets a drop land on it.
    for (const type of ["dragenter", "dragover"]) this.addEventListener(type, (event) => event.preventDefault());
    this.addEventListener("drop", (event) => {
      event.preventDefault();
      // Copied now: a drop's files can't be read once the event is over.
      void addFonts([...(event.dataTransfer?.files ?? [])]);
    });

    // The plugin's `shortcut` option, or `false` when it's off. Capture phase,
    // so the site's own key handlers can't swallow it first.
    const shortcut: Shortcut | false = JSON.parse(this.getAttribute("shortcut") ?? "false");
    if (!shortcut) return;
    window.addEventListener(
      "keydown",
      (event) => {
        if (!matches(event, shortcut) || typing(event)) return;
        event.preventDefault();
        activate((state.active + 1) % state.candidates.length);
      },
      true,
    );
  }
}

customElements.define("typetron-panel", TypetronPanel);
