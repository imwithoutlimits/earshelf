import test from "node:test";
import assert from "node:assert/strict";
import { brandIconPath, isWellGemsBrand } from "./brand.ts";

test("WellGems brand spellings resolve to the WellGems icon", () => {
  for (const brand of ["WellGems", "wellgems", "wellsgem", "tapestry"]) {
    assert.equal(isWellGemsBrand(brand), true, brand);
    assert.equal(brandIconPath(brand), "/icons/wellsgem-icon-512.png", brand);
  }
});

test("Finishora brand spellings resolve to the Finishora icon", () => {
  for (const brand of ["finishora", "Finishora", "earshelf"]) {
    assert.equal(isWellGemsBrand(brand), false, brand);
    assert.equal(brandIconPath(brand), "/icons/icon-512.png", brand);
  }
});
