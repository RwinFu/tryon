import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, CATALOG_BY_ID, toEngineSpec, assetFidelity } from "../src/frame/retail.js";
import { buildFrame } from "../src/frame/geometry.js";
import { seatAnchors, seatOffsetsFor } from "../src/engine/seating.js";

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


test("each retail front is seated at its measured bridge with complete finite meshes", () => {
  for (const product of CATALOG) {
    const spec = toEngineSpec(product);
    const { built, bridgeCells } = seatAnchors(spec);
    assert.ok(bridgeCells > 0, product.id);
    const gap = seatOffsetsFor(spec).report.bridgeGap;
    assert.ok(Number.isFinite(gap) && Math.abs(gap) < 1, product.id);
    const names = built.parts.map(p => p.name);
    if (spec.material === "acetate") {
      assert.ok(names.includes("rimFront") && !names.includes("bridge"));
      assert.ok(spec.frontOutline.length > 40);
      if (spec.stud) assert.ok(names.includes("studR") && names.includes("studL"));
    } else {
      assert.ok(spec.wireBridge && names.includes("bridge"));
    }
    for (const geo of Object.values(built.roles)) {
      assert.ok(geo.position.every(Number.isFinite) && geo.normal.every(Number.isFinite));
      assert.ok(geo.index.every(i => i >= 0 && i < geo.vertexCount));
    }
  }
});
