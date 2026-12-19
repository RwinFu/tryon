import test from "node:test";
import assert from "node:assert/strict";
import { mergedCatalog, saveFrame, savedFrames, newFrameId, removeFrame } from "../src/studio/library.js";

test("the frame library keeps both contours, updates a SKU and removes only that frame", () => {
  const values = new Map();
  const storage = { getItem: k => values.get(k), setItem: (k, v) => values.set(k, v) };
  const id = newFrameId();
  const b = { id: newFrameId(), name: "B" };
  const p = { id, name: "A", spec: { lensPathL: [{ x: -1, y: 1 }], lensPathR: [{ x: 2, y: 1 }] } };
  saveFrame(p, storage);
  saveFrame(b, storage);
  saveFrame({ ...p, name: "C" }, storage);
  assert.deepEqual(savedFrames(storage), [{ ...p, name: "C" }, b]);
  removeFrame(id, storage);
  assert.deepEqual(savedFrames(storage), [b]);
});

test("store export retains metadata and rejects duplicate IDs and variant codes", () => {
  const store = { version: 3, products: [{ id: "A", price: 520, colors: [{ sku: "ALT" }] }] };
  const item = { id: "B", sku: "B" };
  const result = mergedCatalog(store, [item]);
  assert.deepEqual(result.products, [item, ...store.products]);
  assert.equal(store.products.length, 1);
  assert.throws(() => mergedCatalog(store, [{ id: "A" }]));
  assert.throws(() => mergedCatalog(store, [{ id: "ALT" }]));
  assert.deepEqual(mergedCatalog([], [item]).products, [item]);
});
