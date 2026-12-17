// NV-238 (CHG-45): static product list for the unified product rail.
// No session, no permission filtering: every product is listed; a product whose
// link has not been configured renders as disabled. Permission-aware lists come
// after the UI gate NV-138 in a separate task.

/** @typedef {{ id: string, name: { zh: string, en: string }, icon: string }} ProductDef */

const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

/** Hub (product directory). */
export const HUB = {
  id: "hub",
  name: { zh: "返回 Hub", en: "Back to Hub" },
  icon: svg('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
};

/** @type {readonly ProductDef[]} Order is the display order. */
export const PRODUCTS = Object.freeze([
  { id: "terminal", name: { zh: "情报终端", en: "Intelligence Terminal" }, icon: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 15l3-3-3-3M12 15h5"/>') },
  { id: "dataos", name: { zh: "DataOS", en: "DataOS" }, icon: svg('<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>') },
  { id: "mm", name: { zh: "做市指标看板", en: "Market-Making Metrics" }, icon: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>') },
  { id: "dashboard", name: { zh: "实时大盘", en: "Live Dashboard" }, icon: svg('<rect x="3" y="3" width="8" height="10" rx="1.5"/><rect x="13" y="3" width="8" height="6" rx="1.5"/><rect x="13" y="11" width="8" height="10" rx="1.5"/><rect x="3" y="15" width="8" height="6" rx="1.5"/>') },
  { id: "bsc", name: { zh: "BSC 做市", en: "BSC Market Making" }, icon: svg('<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 8l3.5 2v4L12 16l-3.5-2v-4z"/>') },
  { id: "robots", name: { zh: "Robots 操作", en: "Robots" }, icon: svg('<rect x="5" y="8" width="14" height="11" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16.5h6"/>') },
  { id: "tools", name: { zh: "Nox Tools", en: "Nox Tools" }, icon: svg('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z"/>') },
]);
