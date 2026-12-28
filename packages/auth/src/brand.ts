/**
 * Which product is asking. Callers pass "finishora" / "WellGems" today;
 * legacy internal names (earshelf / tapestry / wellsgem) still resolve.
 * NOTE: the old /wellsgem/ test never matched "WellGems", so WellGems
 * requested Finishora's /icons/icon-512.png (absent from its build) and
 * showed broken alt text. Match the real brand spelling.
 */
export function isWellGemsBrand(brand: string): boolean {
  return /wellgems|wellsgem|tapestry/i.test(brand);
}

/** App icon path served by each product's own build. */
export function brandIconPath(brand: string): string {
  return isWellGemsBrand(brand) ? "/icons/wellsgem-icon-512.png" : "/icons/icon-512.png";
}
