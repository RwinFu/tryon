import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, CATALOG_BY_ID, toEngineSpec, assetFidelity } from "../src/frame/retail.js";
import { buildFrame } from "../src/frame/geometry.js";

test("published frames have sourced images and bilateral contours", () => {
  assert.equal(CATALOG_BY_ID.size, CATALOG.length);
  for (const product of CATALOG) {
    assert.equal(new URL(product.productImage).protocol, "https:");
    assert.ok(product.modelCode && product.imageSource);
    assert.equal(assetFidelity(product).sellable, false);
    const spec = toEngineSpec(product);
    for (const path of [spec.lensPathL, spec.lensPathR]) {
      assert.ok(path.length >= 12 && path.flat().every(Number.isFinite));
    }
    assert.ok(buildFrame(spec).meta.size.every(n => Number.isFinite(n) && n > 0));
  }
});
