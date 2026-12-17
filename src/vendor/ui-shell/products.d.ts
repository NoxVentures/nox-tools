export interface ProductDef {
  id: string;
  name: { zh: string; en: string };
  /** Inline SVG markup (trusted, shipped with this package). */
  icon: string;
}
export declare const HUB: ProductDef;
export declare const PRODUCTS: readonly ProductDef[];
