// The published selection is independent of the legacy geometry fixtures.
import data from "../../products.json" with { type: "json" };
export { toEngineSpec, assetFidelity, parseSize, FACE_SHAPES } from "./catalog.js";
export const CATALOG = data.products;
export const CATALOG_BY_ID = new Map(CATALOG.map(p => [p.id, p]));
