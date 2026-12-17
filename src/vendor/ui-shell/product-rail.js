// NV-238 (CHG-45): unified product rail — the only left-hand column in every NoxVentures product.
// Each product stays an independent app with its own session (ADR-001); its own page navigation lives in
// the 48px top bar. This rail only links between products and back to the Hub.
//
// Framework-free: a Web Component with an open Shadow DOM, so product global CSS (antd, Arco, Tailwind,
// hand-written resets) cannot restyle it and frameworks never see its children (no hydration mismatch).
// Colours come from @noxventures/ui-tokens custom properties, which inherit into the shadow tree; every
// var() has the dark-theme value as a fallback so the rail still renders without the token sheet.
//
// No session, no permission filtering, no network requests.

import { HUB, PRODUCTS } from "./products.js";

/** @typedef {import("./products.js").ProductDef} ProductDef */
/** @typedef {{ current?: string | null, lang?: string | null, hubHref?: string | null, links?: Record<string, string> | null, products?: readonly ProductDef[] | null }} RailOptions */
/** @typedef {{ id: string, label: string, href: string | null, current: boolean, disabled: boolean, icon: string }} RailItem */

export const TAG_NAME = "nox-product-rail";

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
/** @param {string} value */
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => ESCAPES[/** @type {keyof typeof ESCAPES} */ (c)]);

/**
 * Accept only http(s) URLs and same-origin absolute paths. Anything else (javascript:, data:, protocol-relative
 * //host, empty) is treated as "not configured".
 * @param {unknown} href
 * @returns {string | null}
 */
export function safeHref(href) {
  if (typeof href !== "string") return null;
  const value = href.trim();
  if (!value) return null;
  if (/^https?:\/\/[^\s]+$/i.test(value)) return value;
  if (/^\/(?!\/)[^\s]*$/.test(value)) return value;
  return null;
}

/** @param {string | null | undefined} lang */
export const normalizeLang = (lang) => (typeof lang === "string" && /^en\b/i.test(lang) ? "en" : "zh");

const TEXT = {
  zh: { nav: "产品", notConfigured: "未配置链接" },
  en: { nav: "Products", notConfigured: "Link not configured" },
};

/**
 * Resolve the rail into plain items. Products can reuse this to list the same links in their narrow-screen
 * top-bar menu (the rail itself is hidden at ≤860px).
 * @param {RailOptions} [options]
 * @returns {{ lang: "zh" | "en", hub: RailItem, products: RailItem[] }}
 */
export function resolveRail(options = {}) {
  const lang = normalizeLang(options.lang);
  const links = options.links ?? {};
  const list = options.products ?? PRODUCTS;
  /** @param {ProductDef} def @param {string | null} href */
  const item = (def, href) => ({
    id: def.id,
    label: def.name[lang],
    href,
    current: def.id === options.current,
    disabled: href === null,
    icon: def.icon,
  });
  return {
    lang,
    hub: item(HUB, safeHref(options.hubHref)),
    products: list.map((def) => item(def, safeHref(links[def.id]))),
  };
}

export const RAIL_STYLE = `
:host {
  display: block;
  box-sizing: border-box;
  width: var(--product-rail-w, 56px);
  height: 100%;
  color: var(--text-2, #c5d4cf);
  font: 500 var(--fs-12, 12px)/1.35 var(--ui-font, -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif);
}
*, *::before, *::after { box-sizing: border-box; }
nav {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  height: 100%;
  padding: 4px 0 8px;
  background: var(--surface, #09141a);
  border-right: 1px solid var(--line, #1b2c35);
}
ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; align-items: center; gap: 4px; }
.hub {
  display: flex;
  align-items: center;
  justify-content: center;
  height: calc(var(--topbar-h, 48px) - 4px);
  width: 100%;
  margin-bottom: 4px;
  border-bottom: 1px solid var(--line, #1b2c35);
}
li { position: relative; }
.item {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: var(--radius, 6px);
  color: var(--muted, #89969e);
  text-decoration: none;
  outline: none;
  transition: background-color .12s ease, color .12s ease;
}
a.item:hover { background: var(--surface-hover, #10251f); color: var(--text, #eef4f1); }
.item[aria-current="page"] { background: var(--accent-soft, rgba(47, 212, 124, 0.14)); color: var(--accent, #2fd47c); }
.item[aria-current="page"]::before {
  content: "";
  position: absolute;
  left: -8px;
  top: 10px;
  bottom: 10px;
  width: 3px;
  border-radius: 0 2px 2px 0;
  background: var(--accent, #2fd47c);
}
.item[aria-disabled="true"] { opacity: 0.5; cursor: not-allowed; }
.item:focus-visible { outline: 2px solid var(--accent, #2fd47c); outline-offset: 2px; }
.tip {
  position: absolute;
  left: calc(100% + 10px);
  top: 50%;
  transform: translateY(-50%);
  z-index: 1;
  padding: 4px 8px;
  white-space: nowrap;
  border-radius: var(--radius-sm, 4px);
  border: 1px solid var(--line, #1b2c35);
  background: var(--bg-elevated, #060c10);
  color: var(--text, #eef4f1);
  box-shadow: var(--shadow-pop, 0 18px 48px rgba(0, 0, 0, 0.55));
  pointer-events: none;
  opacity: 0;
  visibility: hidden;
  transition: opacity .12s ease;
}
.tip small { display: block; color: var(--muted, #89969e); font-weight: 400; }
.item:hover + .tip, .item:focus-visible + .tip { opacity: 1; visibility: visible; }
@media (prefers-reduced-motion: reduce) { .item, .tip { transition: none; } }
`;

/** @param {RailItem} item @param {string} notConfigured */
function renderItem(item, notConfigured) {
  const label = escapeHtml(item.label);
  const current = item.current ? ' aria-current="page"' : "";
  const tip = `<span class="tip" aria-hidden="true">${label}${item.disabled ? `<small>${escapeHtml(notConfigured)}</small>` : ""}</span>`;
  const inner = item.icon;
  if (item.disabled) {
    // Not a link: focusable so keyboard users still learn the product exists and why it is inert.
    return `<span class="item" role="link" tabindex="0" aria-disabled="true" aria-label="${label}（${escapeHtml(notConfigured)}）" data-product="${escapeHtml(item.id)}"${current}>${inner}</span>${tip}`;
  }
  return `<a class="item" href="${escapeHtml(/** @type {string} */ (item.href))}" aria-label="${label}" data-product="${escapeHtml(item.id)}"${current}>${inner}</a>${tip}`;
}

/**
 * Markup of the shadow root (style + nav). Pure function: used by the element and by tests.
 * @param {RailOptions} [options]
 */
export function renderRail(options = {}) {
  const rail = resolveRail(options);
  const t = TEXT[rail.lang];
  const products = rail.products.map((item) => `<li>${renderItem(item, t.notConfigured)}</li>`).join("");
  return `<style>${RAIL_STYLE}</style><nav aria-label="${escapeHtml(t.nav)}"><div class="hub"><div style="position:relative">${renderItem(rail.hub, t.notConfigured)}</div></div><ul>${products}</ul></nav>`;
}

/** @param {string | null} raw */
function parseLinks(raw) {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

/**
 * Register the custom element (idempotent). Called on import when customElements exists, so importing this
 * module during SSR or in Node is a no-op.
 * @param {string} [tagName]
 */
export function defineProductRail(tagName = TAG_NAME) {
  const registry = globalThis.customElements;
  if (!registry || registry.get(tagName)) return;

  class NoxProductRail extends HTMLElement {
    static get observedAttributes() {
      return ["current", "lang", "hub-href", "links"];
    }
    /** @type {readonly ProductDef[] | null} */
    #products = null;
    get products() {
      return this.#products;
    }
    set products(value) {
      this.#products = Array.isArray(value) ? value : null;
      this.render();
    }
    connectedCallback() {
      if (!this.shadowRoot) this.attachShadow({ mode: "open" });
      this.render();
    }
    attributeChangedCallback() {
      this.render();
    }
    render() {
      if (!this.shadowRoot) return;
      this.shadowRoot.innerHTML = renderRail({
        current: this.getAttribute("current"),
        lang: this.getAttribute("lang") || this.ownerDocument.documentElement.lang,
        hubHref: this.getAttribute("hub-href"),
        links: parseLinks(this.getAttribute("links")),
        products: this.#products,
      });
      for (const el of this.shadowRoot.querySelectorAll('[aria-disabled="true"]')) {
        el.addEventListener("click", (event) => event.preventDefault());
      }
    }
  }
  registry.define(tagName, NoxProductRail);
}

defineProductRail();
