// Shadow DOM styles go through constructed sheets: the CSP blocks <style>
// inside a shadow root. Tokens are re-exposed with a prefix, like the
// v2-blog's shadow-config.css (--sw-font-serif: var(--font-serif)).
const cardSheet = new CSSStyleSheet();
cardSheet.replaceSync(`
  :host { display: block; --sw-font-serif: var(--font-serif); --sw-font-sans: var(--font-sans); }
  h3 { font-family: var(--sw-font-serif); }
  p { font-family: var(--sw-font-sans); }
`);

class FixtureCard extends HTMLElement {
  connectedCallback() {
    if (this.shadowRoot) return;
    const root = this.attachShadow({ mode: "open" });
    root.adoptedStyleSheets = [cardSheet];
    const heading = document.createElement("h3");
    heading.textContent = this.getAttribute("heading") ?? "Card";
    const body = document.createElement("p");
    body.textContent = "Text inside an open shadow root.";
    const field = document.createElement("input");
    field.setAttribute("aria-label", "Field in a shadow root");
    root.append(heading, body, field);
  }
}

class FixtureSealed extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    const root = this.attachShadow({ mode: "closed" });
    const text = document.createElement("p");
    text.textContent = "Text inside a closed shadow root.";
    root.append(text);
    this.dataset.ready = "true";
  }
}

customElements.define("fixture-card", FixtureCard);
customElements.define("fixture-sealed", FixtureSealed);
