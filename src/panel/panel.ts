// The Panel, running in the browser. esbuild bundles it into lib/panel.js,
// which the plugin serves at __typetron/panel.js.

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
`);

class TypetronPanel extends HTMLElement {
  connectedCallback(): void {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [panelSheet];
    const section = document.createElement("section");
    section.setAttribute("aria-label", "Typetron");
    const heading = document.createElement("h2");
    heading.textContent = "Typetron";
    section.append(heading);
    root.append(section);
  }
}

customElements.define("typetron-panel", TypetronPanel);
