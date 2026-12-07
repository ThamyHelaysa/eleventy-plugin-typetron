// The Panel, running in the browser. esbuild bundles it into lib/panel.js,
// which the plugin serves at __typetron/panel.js.
import type { Shortcut } from "../index.ts";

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
// this can't leak out. `all: initial` drops what the host would inherit.
const panelSheet = new CSSStyleSheet();
panelSheet.replaceSync(`
  :host { all: initial; position: fixed; right: 1rem; bottom: 1rem; z-index: 2147483647; }
  section {
    display: grid; gap: 0.5rem; padding: 0.75rem;
    font: 13px/1.4 system-ui, sans-serif; color: #111; background: #fff;
    border: 1px solid #888; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / 0.2);
  }
  h2 { margin: 0; font: inherit; font-weight: 600; }
  [role="alert"] { margin: 0; color: #b00020; }
  [role="alert"]:empty { display: none; }
  div { display: grid; gap: 0.5rem; }
  label { display: grid; gap: 0.25rem; }
  input, select, button { font: inherit; }
  [role="group"] { display: flex; flex-wrap: wrap; gap: 0.25rem; }
  [aria-pressed="true"] { font-weight: 600; }
  .target { grid-template-columns: 1fr auto; align-items: end; }
  input[type="number"] { width: 5em; }
`);

/** The Token targets: the site's font tokens it gives a value on the root element. */
function siteTokens(): string[] {
  const root = getComputedStyle(document.documentElement);
  return ["--font-sans", "--font-serif", "--font-mono"].filter((token) => root.getPropertyValue(token).trim());
}

/** The Folder fonts, from the font list route next to this script. */
async function folderFonts(): Promise<string[]> {
  return (await fetch(new URL("fonts.json", import.meta.url))).json();
}

// The spec's Candidate shape: Site fonts first, then Candidates holding
// Assignments. Target and font are tagged, so Selector and Group targets fit
// in later without a migration.
type Font = { folder: string } | { dropped: string };
interface Assignment {
  target: { token: string };
  font: Font;
  /** The face's size-adjust, in percent. */
  sizeAdjust?: number;
}
interface Candidate {
  name: string;
  assignments: Assignment[];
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
// with no layer (ADR-0004).
const tokenSheet = new CSSStyleSheet();
document.adoptedStyleSheets = [...document.adoptedStyleSheets, tokenSheet];
let faces: FontFace[] = [];

/** A font's source for a FontFace, or nothing when the font isn't there. */
function source(font: Font, fonts: string[], dropped: Map<string, ArrayBuffer>): string | ArrayBuffer | undefined {
  // ADR-0005: a Dropped font's bytes as they are; a blob: or data: URL would break the site's font-src.
  if ("dropped" in font) return dropped.get(font.dropped);
  if (fonts.includes(font.folder)) return `url("${new URL(`fonts/${encodeURIComponent(font.folder)}`, import.meta.url)}")`;
}

/**
 * Applies the Active candidate's Assignments to the page. One whose font
 * isn't there is skipped, but stays in the state.
 */
function apply(state: State, fonts: string[], dropped: Map<string, ArrayBuffer>): void {
  for (const face of faces) document.fonts.delete(face);
  faces = [];
  let declarations = "";
  for (const { target, font, sizeAdjust = 100 } of state.candidates[state.active]!.assignments) {
    const from = source(font, fonts, dropped);
    if (!from) continue;
    // Each Assignment loads its own face, under its own name, so one font
    // can carry a different size-adjust on two Targets.
    const family = `${fontName(font)} (${target.token})`;
    const face = new FontFace(family, from, { sizeAdjust: `${sizeAdjust}%` });
    document.fonts.add(face);
    faces.push(face);
    declarations += `${target.token}: ${JSON.stringify(family)}; `;
  }
  tokenSheet.replaceSync(`:root { ${declarations}}`);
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
    const [fonts, database] = await Promise.all([folderFonts(), fontDatabase()]);
    // All Dropped fonts' bytes, read once so applying stays synchronous.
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
      apply(state, fonts, dropped);
    };

    const control = (token: string): HTMLDivElement => {
      const candidate = state.candidates[state.active]!;
      const select = document.createElement("select");
      select.dataset.focus = token;
      select.append(
        option("", "Site font"),
        ...fonts.map((font) => option(font)),
        ...[...dropped.keys()].map((name) => option(fontName({ dropped: name }))),
      );
      const assigned = candidate.assignments.find((assignment) => assignment.target.token === token);
      if (assigned && !source(assigned.font, fonts, dropped)) {
        select.append(option(fontName(assigned.font), `${fontName(assigned.font)} (missing)`));
      }
      select.value = assigned ? fontName(assigned.font) : "";
      const size = document.createElement("input");
      size.type = "number";
      size.min = "1";
      size.step = "any";
      size.placeholder = "100";
      size.dataset.focus = `${token} size-adjust`;
      size.setAttribute("aria-label", `${token} size-adjust %`);
      size.value = String(assigned?.sizeAdjust ?? "");
      size.disabled = !assigned;

      const row = document.createElement("div");
      row.className = "target";
      const fontLabel = document.createElement("label");
      fontLabel.append(token, select);
      const sizeLabel = document.createElement("label");
      sizeLabel.append("size-adjust %", size);
      row.append(fontLabel, sizeLabel);
      row.addEventListener("input", () => {
        const others = candidate.assignments.filter((assignment) => assignment.target.token !== token);
        const sizeAdjust = size.valueAsNumber;
        const font = fontFrom(select.value);
        candidate.assignments = select.value
          ? [...others, { target: { token }, font, ...(sizeAdjust > 0 && { sizeAdjust }) }]
          : others;
        size.disabled = !select.value;
        save();
      });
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
    const clear = async (): Promise<void> => {
      localStorage.removeItem(storageKey);
      // clear(), not deleteDatabase: that waits for this open connection to close.
      await write((store) => store.clear());
      dropped.clear();
      state = freshState();
      apply(state, fonts, dropped);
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
      apply(state, fonts, dropped);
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
      const controls = state.active === 0 ? [] : [nameField(), remover, ...tokens.map(control)];
      const adder = button("Add candidate", "add", add);
      body.replaceChildren(list, adder, ...controls, picker(), button("Clear", "clear", clear));
      const focused = focus ? root.querySelector<HTMLElement>(`[data-focus="${focus}"]`) : null;
      focused?.focus();
      if (focused instanceof HTMLInputElement) focused.select();
    };
    render();
    apply(state, fonts, dropped);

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
