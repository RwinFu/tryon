import { existsSync } from "node:fs";
import { scanPicks, SHAPE_COPY } from "../src/engine/fit.js";
import test from "node:test";
import assert from "node:assert/strict";
import { CATALOG, CATALOG_BY_ID, toEngineSpec, assetFidelity } from "../src/frame/retail.js";
import { buildFrame } from "../src/frame/geometry.js";
import { seatAnchors, seatOffsetsFor } from "../src/engine/seating.js";

test("published frames have sourced images and bilateral contours", () => {
  assert.equal(CATALOG_BY_ID.size, CATALOG.length);
  for (const product of CATALOG) {
    if (product.sourceType === "user-reference") {
      assert.ok(product.sizeEstimated);
      assert.ok(existsSync(new URL("../" + product.productImage, import.meta.url)));
    } else assert.equal(new URL(product.productImage).protocol, "https:");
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
    if (["acetate","polymer"].includes(spec.material)) {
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

test("scan picks are distinct, shape-specific and do not infer missing measurements", () => {
  for (const shape of Object.keys(SHAPE_COPY)) {
    const picks = scanPicks(CATALOG,{shape});
    assert.equal(new Set(picks.map(p=>p.modelFamily)).size,4);
    assert.ok(picks[0].bestFor.includes(shape) || SHAPE_COPY[shape].want.includes(picks[0].shape));
  }
  assert.deepEqual(scanPicks(CATALOG,{}),[]);
  assert.notEqual(scanPicks(CATALOG,{shape:"round"})[0].id,scanPicks(CATALOG,{shape:"square"})[0].id);
  const items = [60,50].map(lensW=>({id:lensW,shape:"square",spec:{lensW,dbn:18}}));
  const report = {shape:"round",temple:111,confidence:{temple:95}};
  assert.equal(scanPicks(items,report)[0].id,50);
  report.confidence.temple = 10;
  assert.equal(scanPicks(items,report)[0].id,60);
});

test("Oakley references preserve decimal sizes, lens paths and hinge spacing", async () => {
  const {parseSize} = await import("../src/frame/retail.js");
  const models = CATALOG.filter(p => p.brand === "Oakley");
  assert.equal(new Set(models.map(p => p.sku)).size,9);
  for(const p of models) {
    assert.equal(new URL(p.sourceUrl).hostname, "www.oakley.com");
    for(const url of [p.productImage,p.templeReference]) assert.equal(new URL(url).hostname,"assets2.oakley.com");
    const s = toEngineSpec(p);
    assert.equal(parseSize(p.size).lensW, s.lensW);
    assert.ok(s.hingeWidth >= 130 && s.hingeWidth <= 145);
    const seat = seatOffsetsFor(s, {bridge:18,lateral:3,confidence:{bridge:92}});
    assert.equal(seat.report.scanLateral,1.5);
    assert.equal(seatOffsetsFor(s,{bridge:18,lateral:3,confidence:{bridge:40}}).report.scanLateral,undefined);
  }
});

test("size-aware picks favor measured fit, ignore uncertain metrics and group variants", () => {
  const frame = (id,hingeWidth,dbn,lensW=52) => ({id,shape:"square",spec:{hingeWidth,dbn,lensW}});
  const report = {shape:"round",temple:134,pd:64,bridge:18,confidence:{temple:90,bridge:90,pd:90}};
  const items = [frame("wide",155,17),frame("bridge",134,27),frame("far",134,17,60),
    frame("close",134,17,50),frame("blue",134,17,50)];
  items[3].modelFamily = items[4].modelFamily = "same";
  assert.deepEqual(scanPicks(items,report).map(p=>p.id),["close","far"]);
  assert.equal(scanPicks(items,{...report,temple:154})[0].id,"wide");
  assert.equal(scanPicks(items,{...report,confidence:{}})[0].id,"wide");
  assert.equal(scanPicks([{...items[0],sizeEstimated:true},items[3]],report)[0].id,"close");
});
