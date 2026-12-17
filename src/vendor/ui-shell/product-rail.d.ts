import type { ProductDef } from "./products.js";

export interface RailOptions {
  /** Id of the product rendering the rail (highlighted, aria-current="page"). */
  current?: string | null;
  /** "zh" (default) or "en". */
  lang?: string | null;
  /** Hub URL; http(s) or a same-origin absolute path. Missing/invalid → disabled. */
  hubHref?: string | null;
  /** Product id → URL. Missing/invalid → that product renders disabled. */
  links?: Record<string, string> | null;
  /** Override the built-in product list (order = display order). */
  products?: readonly ProductDef[] | null;
}
export interface RailItem {
  id: string;
  label: string;
  href: string | null;
  current: boolean;
  disabled: boolean;
  icon: string;
}
export declare const TAG_NAME: "nox-product-rail";
export declare const RAIL_STYLE: string;
export declare function escapeHtml(value: string): string;
export declare function safeHref(href: unknown): string | null;
export declare function normalizeLang(lang: string | null | undefined): "zh" | "en";
export declare function resolveRail(options?: RailOptions): { lang: "zh" | "en"; hub: RailItem; products: RailItem[] };
export declare function renderRail(options?: RailOptions): string;
export declare function defineProductRail(tagName?: string): void;
