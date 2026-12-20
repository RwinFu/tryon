/**
 * index.js — تبدیل هندسهٔ رویه‌ای به شیء سه‌بعدی قابل استفاده در صحنه
 *
 * کش می‌کند: هندسه برای هر «شکل+سایز» یک بار ساخته می‌شود؛ عوض‌کردنِ رنگ
 * فقط متریال را عوض می‌کند (بدون بازسازی مش) → تعویض رنگ آنی است.
 */
import { buildFrame, normalizeSpec } from "./geometry.js";
import { specHeadOrigin } from "../engine/seating.js";
import { headOrigin } from "../engine/ear-fit.js";
import { toThreeGeometry } from "./sweep.js";
import { buildMaterials } from "./materials.js";
import { buildDecals, disposeDecals } from "./decals.js";
import { applyHeadOccluder, createHeadOccluder, headOccluderParams } from "../engine/occluder.js";

const geoCache = new Map();

export function frameKey(spec) {
  // Include traced contours and ALL geometry controls. The old key reused a
  // previous photo's mesh when its printed dimensions happened to match.
  const normalized = normalizeSpec(spec);
  for (const key of ["finish", "color", "lens", "metalTint", "metalColor", "accentColor", "translucent"])
    delete normalized[key];
  return JSON.stringify(normalized, (key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]))
      : value);

}

/** هندسهٔ کش‌شده (بدون متریال) */
export function frameGeometry(THREE, spec, opts = {}) {
  // مبدأِ فریم روی سر از همان نشستنِ فیزیکی می‌آید؛ مسیرِ دسته (و لالهٔ گوشِ
  // سرِ نامرئی) به آن بسته است. صفر/NaN هرگز به هندسه نمی‌رسد.
  const origin = opts.origin || specHeadOrigin(spec) || headOrigin();
  const key = frameKey(spec) + "@" + origin.oz.toFixed(1) + (opts.debug ? "#d" : "");
  let entry = geoCache.get(key);
  if (!entry) {
    const built = buildFrame(spec, { origin });
    const roles = {};
    for (const [role, g] of Object.entries(built.roles)) {
      const geo = toThreeGeometry(g, THREE);
      geo.computeBoundingSphere();
      roles[role] = geo;
    }
    // مسیرها را نگه می‌داریم تا بافت‌های عکسی (decals.js) روی همان هندسه بنشینند.
    entry = {
      roles,
      meta: built.meta,
      spec: built.spec,
      tris: built.meta.tris,
      origin,
      paths: built.parts.filter((p) => p.path && p.path.length > 2).map((p) => ({ name: p.name, role: p.role, path: p.path, sw: p.sw })),
    };
    geoCache.set(key, entry);
  }
  return entry;
}

/**
 * ساخت Group کامل فریم.
 * @param THREE  ماژول three
 * @param {object} product  { spec, finish, color, lens, ... }
 * @param {{quality:string, envIntensity:number, scene?:boolean, occluder:boolean}} opts
 */
export function createFrameObject(THREE, product, opts = {}) {
  const spec = product.spec || product;
  const quality = opts.quality || "high";
  const { roles, meta, paths, origin } = frameGeometry(THREE, spec, opts);
  const group = new THREE.Group();
  group.name = "frame";
  let mats = buildMaterials(THREE, {
    finish: product.finish || spec.finish,
    color: product.color || spec.color,
    lens: product.lens || spec.lens || "clear",
    quality,
    envIntensity: opts.envIntensity ?? 1,
    metal: spec.material, wireBridge: spec.wireBridge,
    metalTint: product.metalTint || spec.metalTint,
    metalColor: product.metalColor || spec.metalColor,
    accentColor: product.accentColor || spec.accentColor || (spec.stud ? "#e5e3dc" : undefined),
    translucent: product.translucent ?? spec.translucent,
  });

  const order = { lens: 20, lensEdge: 21, frame: 3, metal: 4, accent: 5, pad: 6, frameTip: 3 };
  for (const [role, geo] of Object.entries(roles)) {
    const mat = mats[role] || mats.frame;
    const mesh = new THREE.Mesh(
      geo,
      mat,
    );
    mesh.name = role;
    mesh.renderOrder = order[role] ?? 1;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    group.add(mesh);
  }

  // بافت‌های عکسی (خطِ تولیدِ kit.js): روی هندسهٔ واقعی می‌نشینند، پس از نیمرخ هم درست‌اند.
  let decalMeshes = [];
  if (product.decals && (product.decals.front || product.decals.templeL || product.decals.templeR)) {
    decalMeshes = buildDecals(THREE, product.decals, { paths, spec, quality, meta, onTexture: opts.onTexture });
    for (const m of decalMeshes) group.add(m);
  }

  // «سر نامرئی»: فقط عمق می‌نویسد تا بخشی از دسته‌ها که پشت گونه/شقیقه است پنهان شود.
  // جلویش همیشه پشت صفحهٔ چشم است، پس هرگز روی عدسی و حلقهٔ فریم نمی‌افتد.
  let occluder = null;
  if (opts.occluder !== false) {
    occluder = createHeadOccluder(
      THREE,
      headOccluderParams({
        frameHalfWidth: meta.hingeX || meta.size[0] / 2,
        faceWmm: opts.faceWmm,
        vertexDistance: opts.vertexDistance,
        origin,
      }),
    );
    group.add(occluder);
  }

  group.userData = {
    meta,
    specs: meta,
    mats,
    key: frameKey(spec),
    decals: decalMeshes,
    disposeAll() {
      for (const m of group.children) {
        if (m.isMesh && m.userData?.own) m.geometry.dispose();
      }
      disposeDecals(decalMeshes);
    },
  };
  group.updateMatrix();
  return {
    group,
    /** عوض‌کردن رنگ/عدسی بدون بازسازی هندسه */
    setVariant(product2) {
      const next = buildMaterials(THREE, {
        finish: product2.finish || spec.finish,
        color: product2.color || spec.color,
        lens: product2.lens || spec.lens || "clear",
        quality,
        envIntensity: opts.envIntensity ?? 1,
        metal: spec.material, wireBridge: spec.wireBridge,
        metalTint: product2.metalTint || spec.metalTint,
        metalColor: product2.metalColor || spec.metalColor,
        accentColor: product2.accentColor || spec.accentColor || (spec.stud ? "#e5e3dc" : undefined),
        translucent: product2.translucent ?? spec.translucent,
      });
      for (const m of group.children) {
        if (!m.isMesh || m.name === "occluder" || decalMeshes.includes(m)) continue;
        const role = m.name;
        const mat = next[role] || next.frame;
        m.material = mat;
      }
      for (const m of new Set(Object.values(mats))) m.dispose?.();
      mats = next;
      group.userData.mats = next;
      return next;
    },
    /** «سر نامرئی» را با پهنای صورتِ اندازه‌گیری‌شده (mm) هم‌اندازه می‌کند */
    fitHead(faceWmm, vertexDistance) {
      if (!occluder) return null;
      const p = headOccluderParams({ frameHalfWidth: meta.hingeX || meta.size[0] / 2, faceWmm, vertexDistance, origin });
      applyHeadOccluder(occluder, p);
      return p;
    },
    dispose() {
      for (const m of new Set(Object.values(mats))) m.dispose?.();
      disposeDecals(decalMeshes);
      decalMeshes = [];
      // هندسهٔ فریم در کش است (برای تعویض آنی)؛ فقط سرِ نامرئی مالِ همین نمونه است
      if (occluder) {
        for (const child of occluder.children || [occluder]) {
          child.geometry?.dispose();
        }
        (occluder.children?.[0] || occluder).material?.dispose();
      }
    },
  };
}

export function clearFrameCache() {
  for (const e of geoCache.values()) for (const g of Object.values(e.roles)) g.dispose();
  geoCache.clear();
}

export { buildFrame };
