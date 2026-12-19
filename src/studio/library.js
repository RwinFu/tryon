// Only product data belongs in the merchant library. Never persist a face.
const KEY = "vt.custom";

export function newFrameId() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return "FRAME-" + Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
}

export function savedFrames(storage = localStorage) {
  const frames = JSON.parse(storage.getItem(KEY) || "[]");
  if (!Array.isArray(frames) || frames.some(p => !p?.id))
    throw new Error("فهرست ذخیره‌شده خوانده نشد.");
  return frames;
}

export function saveFrame(product, storage = localStorage) {
  const list = savedFrames(storage);
  const next = [product, ...list.filter(p => p.id !== product.id)];
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function removeFrame(id, storage = localStorage) {
  const next = savedFrames(storage).filter(p => p.id !== id);
  storage.setItem(KEY, JSON.stringify(next));
  return next;
}

// Keep IDs, variant SKUs, links and prices in the existing store intact.
export function mergedCatalog(base, frames) {
  const products = Array.isArray(base) ? base : base?.products ?? base?.items;
  if (!Array.isArray(products)) throw new Error("ساختار کاتالوگ فروشگاه معتبر نیست.");
  const keys = new Set(products.flatMap(p => [p.id, p.sku, ...(p.colors || []).map(c => c.sku)])
    .filter(x => x != null).map(String));
  for (const p of frames) {
    if (keys.has(String(p.id)) || (p.sku && keys.has(String(p.sku))))
      throw new Error("کد تکراری در فروشگاه «" + p.id + "» است. کد دیگری انتخاب کنید.");
    keys.add(String(p.id));
    if (p.sku) keys.add(String(p.sku));
  }
  const { items, ...meta } = Array.isArray(base) ? {} : base;
  return { version: 3, ...meta, products: [...frames, ...products] };
}

// Embed cutouts as compressed images, never JSON arrays of individual pixels.
export function portableDecals(decals) {
  if (!decals) return null;
  const out = {};
  for (const [key, part] of Object.entries(decals)) {
    if (!part?.image) continue;
    const im = part.image;
    if (typeof im === "string") { out[key] = part; continue; }
    const cv = document.createElement("canvas");
    cv.width = im.width;
    cv.height = im.height;
    cv.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
    out[key] = { ...part, image: cv.toDataURL("image/webp", 0.9) };
  }
  return out;
}
