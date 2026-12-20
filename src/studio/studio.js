/**
 * studio.js — استودیوی فریم: «عکس محصول → مدل سه‌بعدی» و ساخت فریم جدید
 * بدون Blender؛ خروجی GLB + PNG + ورودیِ products.json.
 */
import { newFrameId, savedFrames, saveFrame, removeFrame, mergedCatalog, portableDecals } from "./library.js";
import * as THREE from "three";
import { buildFrame } from "../frame/geometry.js";
import { createFrameObject, clearFrameCache } from "../frame/index.js";
import { SHAPE_PRESETS, SHAPE_KEYS, lensOutline, resample, smoothPts } from "../frame/shapes.js";
import { CATALOG, toEngineSpec } from "../frame/retail.js";
import { exportGLB } from "../frame/glb.js";
import { appearanceOf, frameFromImage, guessShape, templeFromSidePhoto, traceOverlay } from "../frame/photogram.js";
import { buildFrameKit, applyFix, kitFixes } from "../frame/kit.js";
import { buildStudioEnvironment, finishForLook } from "../frame/materials.js";

const $ = (s) => document.querySelector(s);
/* ابزارهای کوچک — بالای فایل، چون کدِ سطحِ ماژول (هنگام لود) از آن‌ها استفاده می‌کند
   (const در پایین فایل = Temporal Dead Zone = «Ec is not a function» و صفحهٔ سفید) */
function esc(s) {
  return String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
}
function fmt(v, u) {
  return v === undefined || v === null ? "—" : String(+Number(v).toFixed(2)) + (u ? " " + u : "");
}
function circlePath(rx, ry, n = 96) {
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: +(Math.cos(a) * rx).toFixed(2), y: +(Math.sin(a) * ry).toFixed(2) };
  });
}
const state = {
  id: newFrameId(),
  spec: { ...toEngineSpec(CATALOG[0]), name: CATALOG[0].name },
  finish: CATALOG[0].finish || "polished-black",
  color: CATALOG[0].colors?.[0]?.color || "#22252b",
  metalColor: CATALOG[0].colors?.[0]?.metalColor || "#c9a45e",
  lens: CATALOG[0].lens || "clear",
  yaw: -0.5,
  pitch: 0.16,
  dist: 1.18,
  turn: true,
  bg: "#12161b",
  traced: null,
  decals: null,
  kit: null,
};

/* ── صحنه ─────────────────────────────────────────────────────────── */
const canvas = $("#view");
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
// Neutral: رنگِ واقعیِ فریم در استودیو همان رنگِ ویترین بماند (ACES رنگ را می‌شوید)
renderer.toneMapping = "neutral" in THREE ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.environment = buildStudioEnvironment(THREE, renderer, { warmth: 0.12 });
scene.environmentIntensity = 1.1;
const camera = new THREE.PerspectiveCamera(24, 1, 1, 6000);
scene.add(new THREE.HemisphereLight(0xffffff, 0x2d323a, 0.5));
const key = new THREE.DirectionalLight(0xffffff, 1.05);
key.position.set(-1.6, 2.6, 3.4);
scene.add(key);
const fill = new THREE.DirectionalLight(0xbfd4ff, 0.35);
fill.position.set(2.4, 0.4, -1.6);
scene.add(fill);
const holder = new THREE.Group();
scene.add(holder);
const ground = new THREE.Mesh(
  new THREE.CircleGeometry(260, 64),
  new THREE.MeshStandardMaterial({ color: 0x0d1013, roughness: 0.5, metalness: 0, transparent: true, opacity: 0.75 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -78;
ground.visible = false;
scene.add(ground);

function resize() {
  const r = canvas.getBoundingClientRect();
  renderer.setSize(r.width, r.height, false);
  camera.aspect = r.width / r.height;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);

let obj = null;
let rebuildReq = 0;
const currentProductSpec = () => ({ spec: effectiveSpec(), finish: state.finish, color: state.color, lens: state.lens, metalColor: state.metalColor, decals: state.decals });
/** بازسازی هندسه — چند رویداد اسلایدر در یک فریم، یک بار ساخته می‌شود (کشیدن اسلایدر روان می‌ماند) */
function rebuild() {
  if (rebuildReq) return;
  rebuildReq = requestAnimationFrame(() => {
    rebuildReq = 0;
    rebuildNow();
  });
}
function studioReadiness(spec) {
  const checks = [
    [spec.lensW >= 38 && spec.lensW <= 68, "عرض عدسی در محدودهٔ ۳۸ تا ۶۸ میلی‌متر است", "fail"],
    [spec.dbn >= 12 && spec.dbn <= 26, "پل در محدودهٔ فیزیکی ۱۲ تا ۲۶ میلی‌متر است", "fail"],
    [spec.templeLen >= 105 && spec.templeLen <= 160, "طول دسته قابل تولید است", "fail"],
    [spec.lensH > 20 && spec.lensH < spec.lensW * 1.08, "نسبت ارتفاع به عرض عدسی معتبر است", "fail"],
    [spec.rimW >= 1.2 && spec.rimW <= 8.5, "ضخامت نوار فریم معتبر است", "fail"],
    [spec.templeW >= 2.5 && spec.templeT >= 1, "مقطع دسته برای مدل سه‌بعدی کافی است", "warn"],
    [!!(state.traced || spec.shape), state.traced ? "خط عدسی از عکس ثبت شده است" : "قالب پارامتریک مشخص است", "warn"],
  ];
  const hard = checks.filter(([ok, , level]) => !ok && level === "fail").length;
  const warn = checks.filter(([ok, , level]) => !ok && level === "warn").length;
  return { checks, hard, warn, score: Math.max(0, 100 - hard * 25 - warn * 10), ready: hard === 0 };
}

function renderReadiness(spec) {
  const box = $("#readiness"), list = $("#readinessList"), score = $("#readinessScore");
  if (!box || !list || !score) return;
  const qa = studioReadiness(spec);
  box.dataset.state = qa.ready ? "ready" : "fail";
  score.textContent = `${qa.score}% · ${qa.ready ? (qa.warn ? "نیاز به بازبینی" : "ابعاد در محدوده‌اند") : "اصلاح لازم"}`;
  list.innerHTML = qa.checks.map(([ok, text, level]) => `<li class="${ok ? "" : level}">${ok ? text : "اصلاح: " + text}</li>`).join("");
}

function rebuildNow() {
  const product = currentProductSpec();
  const spec = product.spec;
  if (obj) {
    holder.remove(obj.group);
    obj.dispose();
  }
  clearFrameCache();
  obj = createFrameObject(THREE, product, { quality: "high", occluder: false, envIntensity: 1.15 });
  obj.group.traverse((o) => (o.matrixAutoUpdate = true));
  holder.add(obj.group);
  $("#triCount").textContent = new Intl.NumberFormat("en").format(obj.group.userData.meta.tris);
  $("#sizeOut").textContent = `${spec.lensW} □ ${spec.dbn} – ${spec.templeLen} mm`;
  renderReadiness(spec);
}
/** فقط رنگ/عدسی: متریال عوض می‌شود، هندسه دست‌نخورده (پیش‌نمایش زندهٔ رنگ بدون مکث) */
function recolor() {
  if (!obj) return rebuild();
  obj.setVariant(currentProductSpec());
}
const effectiveSpec = () => ({ ...state.spec, ...(state.traced || {}) });

function frameCam() {
  if (!obj) return;
  const box = new THREE.Box3().setFromObject(holder);
  const sph = box.getBoundingSphere(new THREE.Sphere());
  const d = (sph.radius / Math.sin((camera.fov * Math.PI) / 360)) * state.dist;
  const { yaw, pitch } = state;
  camera.position.set(
    sph.center.x + Math.sin(yaw) * Math.cos(pitch) * d,
    sph.center.y + Math.sin(pitch) * d,
    sph.center.z + Math.cos(yaw) * Math.cos(pitch) * d,
  );
  camera.lookAt(sph.center);
  ground.position.y = box.min.y - 3;
}
let lastDraw = "";
renderer.setAnimationLoop((t) => {
  if (document.hidden || document.querySelector("virtual-tryon:not([hidden])")) return;
  const key = [state.yaw, state.pitch, state.dist, ground.visible, canvas.width, canvas.height, obj?.group.uuid, obj?.group.userData.mats.frame.uuid].join();
  if (!state.turn && lastDraw === key) return;
  lastDraw = key;
  if (state.turn) state.yaw = -0.5 + Math.sin(t / 5200) * 0.72;
  frameCam();
  renderer.render(scene, camera);
});

/* ── کنترل‌ها ─────────────────────────────────────────────────────── */
const CONTROLS = [
  { g: "شکل و فرم" },
  { k: "shape", label: "قالب", type: "select", options: ["custom (از عکس)", ...SHAPE_KEYS] },
  { k: "lensW", label: "عرض عدسی", min: 38, max: 68, step: 0.5, unit: "mm" },
  { k: "lensH", label: "ارتفاع عدسی", min: 24, max: 62, step: 0.5, unit: "mm" },
  { k: "dbn", label: "پل (DBN)", min: 12, max: 26, step: 0.5, unit: "mm" },
  { k: "exp", label: "تیزی گوشه‌ها", min: 1.8, max: 12, step: 0.1, hint: "۲=گرد · ۵=مربعی" },
  { k: "depth", label: "نسبت ارتفاع/عرض", min: 0.5, max: 1.15, step: 0.01 },
  { k: "catAmp", label: "کشیدگی گربه‌ای", min: 0, max: 0.9, step: 0.01 },
  { k: "catWidth", label: "پهنای بال گربه‌ای", min: 0.1, max: 0.9, step: 0.01 },
  { k: "teardrop", label: "تِردراپ (خلبانی)", min: 0, max: 0.55, step: 0.01 },
  { k: "nasalNotch", label: "برش بینی", min: 0, max: 0.5, step: 0.01 },
  { k: "topWide", label: "پهنای بالای لنز", min: 0.85, max: 1.3, step: 0.01 },
  { k: "lensTiltDeg", label: "چرخش لنز", min: -14, max: 14, step: 0.5, unit: "°" },
  { g: "ساختار فریم" },
  { k: "style", label: "حلقه", type: "select", options: ["full", "half", "brow", "rimless"] },
  { k: "rimW", label: "عرض نوار فریم", min: 1.2, max: 8.5, step: 0.1, unit: "mm" },
  { k: "rimT", label: "ضخامت فریم", min: 1, max: 6.5, step: 0.1, unit: "mm" },
  { k: "bevel", label: "پخ/گِردی برش", min: 0, max: 0.5, step: 0.01 },
  { k: "baseCurve", label: "منحنی بیس (Wrap)", min: 2, max: 10, step: 0.25, hint: "BC لنز = پیچش دور سر" },
  { k: "pantoDeg", label: "شیب پانتوسکوپیک", min: 0, max: 16, step: 0.5, unit: "°" },
  { k: "splayDeg", label: "زاویهٔ دسته", min: 0, max: 12, step: 0.25, unit: "°" },
  { k: "templeLen", label: "طول دسته", min: 105, max: 160, step: 1, unit: "mm" },
  { k: "templeW", label: "عرض دسته", min: 2.5, max: 9, step: 0.1, unit: "mm" },
  { k: "templeT", label: "ضخامت دسته", min: 1, max: 4.5, step: 0.1, unit: "mm" },
  { k: "earDrop", label: "افت پشت گوش", min: 0, max: 22, step: 0.5, unit: "mm" },
  { k: "bridgeDrop", label: "ارتفاع پل", min: -0.2, max: 1.2, step: 0.02 },
  { k: "bridgeArch", label: "قوس پل", min: 0, max: 12, step: 0.2, unit: "mm" },
  { g: "متریال و عدسی" },
  { k: "material", label: "جنس", type: "select", options: ["acetate", "metal", "titanium", "steel"] },
  { k: "color", label: "رنگ بدنه", type: "color" },
  { k: "metalColor", label: "رنگ یراق", type: "color" },
  { k: "lens", label: "عدسی", type: "select", options: ["clear", "gradient", "photo", "mirror", "blue"] },
  { k: "translucent", label: "شفافیت عدسی استات", min: 0, max: 0.85, step: 0.01, type: "num" },
  { g: "جزئیات" },
  { k: "doubleBridge", label: "پل دوبل (خلبانی)", type: "bool" },
  { k: "highBridge", label: "پل بلند (فریم آسیایی)", type: "bool" },
  { k: "nosePads", label: "پد بینی", type: "bool" },
  { k: "hinge", label: "لولا و پیچ", type: "bool" },
  { k: "endpiece", label: "قطعهٔ انتهایی", type: "bool" },
];

function buildControls() {
  const box = $("#controls");
  const spec = effectiveSpec();
  box.innerHTML = "";
  for (const c of CONTROLS) {
    if (c.g) {
      box.insertAdjacentHTML("beforeend", `<h4>${c.g}</h4>`);
      continue;
    }
    const id = "c_" + c.k;
    let inner;
    if (c.type === "select") {
      const v = spec[c.k];
      inner = `<select id="${id}" data-k="${c.k}">${(c.options || [])
        .map((o) => `<option value="${o}" ${String(o).startsWith(String(v)) ? "selected" : ""}>${o}</option>`)
        .join("")}</select>`;
    } else if (c.type === "bool") {
      inner = `<label class="sw"><span>${c.label}</span><input type="checkbox" id="${id}" data-k="${c.k}" ${spec[c.k] ? "checked" : ""}><i></i></label>`;
    } else if (c.type === "color") {
      const v = state[c.k] || "#22252b";
      inner = `<div class="colorrow"><input type="color" id="${id}" data-k="${c.k}" value="${v}"><code>${v}</code></div>`;
    } else {
      const v = spec[c.k] ?? c.min;
      inner = `<input type="range" id="${id}" data-k="${c.k}" min="${c.min}" max="${c.max}" step="${c.step}" value="${v}"><output>${fmt(v, c.unit)}</output>`;
    }
    box.insertAdjacentHTML(
      "beforeend",
      `<div class="row ${c.type ? c.type : "range"}">${c.type === "bool" ? "" : `<label for="${id}">${c.label}${c.hint ? `<em>${c.hint}</em>` : ""}</label>`}${inner}</div>`,
    );
  }
  for (const el of box.querySelectorAll("[data-k]")) {
    const k = el.dataset.k;
    const c = CONTROLS.find((x) => x.k === k);
    el.addEventListener(el.type === "checkbox" || el.tagName === "SELECT" ? "change" : "input", () => onControl(k, c, el));
  }
}

function onControl(k, c, el) {
  let v =
    el.type === "checkbox" ? el.checked : el.tagName === "SELECT" ? el.value.split(" ")[0] : el.type === "color" ? el.value : parseFloat(el.value);
  if (k === "color" || k === "metalColor") {
    state[k] = v;
    el.parentElement.querySelector("code").textContent = v;
    return recolor();
  }
  if (k === "lens") {
    state.lens = v;
    return recolor();
  }
  if (k === "shape") {
    $("#textureOption").hidden = true;
    state.decals = state.kit = lastPhoto = null;
    if (v === "custom") {
      state.traced = state.traced || { lensPath: circlePath(26, 21) };
      rebuild();
      return;
    }
    const keep = { lensW: state.spec.lensW, dbn: state.spec.dbn, templeLen: state.spec.templeLen };
    state.traced = null;
    state.spec = { ...keep, ...SHAPE_PRESETS[v], shape: v };
    state.spec.lensH = +(state.spec.lensW * state.spec.depth).toFixed(1);
    buildControls();
    return rebuild();
  }
  if (!state.traced && state.spec.frontOutline && ["lensW","lensH","dbn"].includes(k)) {
    const {lensW,lensH,dbn,frontOutline,stud} = state.spec;
    // Scale each half around its inner edge. Bridge width is independent of lens size.
    const transform = ([x,y]) => {
      const w = k === "lensW" ? v/lensW : 1;
      const half = (k === "dbn" ? v : dbn)/2;
      const d = Math.abs(x)-dbn/2;
      return [d < 0 ? x*half*2/dbn : Math.sign(x)*(half+d*w), k === "lensH" ? y*v/lensH : y];
    };
    state.spec.frontOutline = frontOutline.map(transform);
    if (stud) state.spec.stud = [...transform(stud),stud[2]];
  }
  if (!state.traced && state.spec.lensPathR && (k === "lensW" || k === "lensH")) {
    const axis = k === "lensW" ? 0 : 1;
    const scale = v / state.spec[k];
    for (const key of ["lensPathL","lensPathR"]) state.spec[key] = state.spec[key].map(pt =>
      pt.map((value, i) => i === axis ? value * scale : value));
  }
  if (state.traced && (k === "lensW" || k === "lensH")) {
    const axis = k === "lensW" ? "x" : "y";
    const scale = v / state.spec[k];
    for (const key of ["lensPath", "lensPathL", "lensPathR"]) {
      if (state.traced[key]) state.traced[key] = state.traced[key].map(p => ({ ...p, [axis]: p[axis] * scale }));
    }
    const front = frontTexture || state.kit?.decals?.front;
    if (front) {
      for (const dim of axis === "x" ? ["wMm", "dxMm"] : ["hMm", "dyMm"]) front[dim] *= scale;
    }
  }
  state.spec[k] = v;
  if (k === "depth") state.spec.lensH = +((state.spec.lensW || 52) * v).toFixed(1);
  if (k === "lensH") state.spec.depth = undefined;
  const out = el.parentElement?.querySelector("output");
  if (out) out.textContent = fmt(v, c?.unit);
  rebuild();
}


/* ── پریست‌ها، ذخیره، خروجی ────────────────────────────────────────── */
function buildPresets() {
  const box = $("#presets");
  box.innerHTML = CATALOG.map(
    (p) => `<button data-p="${p.id}" title="${esc(p.name)}"><span>${esc(p.name)}</span><em>${p.shape}</em></button>`,
  ).join("");
  box.querySelectorAll("[data-p]").forEach((b) =>
    b.addEventListener("click", () => {
      const p = CATALOG.find((x) => x.id === b.dataset.p);
      resetDraft();
      state.spec = toEngineSpec(p);
      state.traced = null;
      state.finish = p.finish || "polished-black";
      state.color = p.colors?.[0]?.color || "#22252b";
      state.metalColor = p.colors?.[0]?.metalColor || "#c9a45e";
      state.lens = p.lens || "clear";
      state.name = p.name;
      $("#productSelect").value = p.id;
      buildControls();
      rebuild();
    }),
  );
}
$("#productSelect").innerHTML = '<option value="" disabled>فریم از عکس</option>' + CATALOG.map((p) => `<option value="${p.id}">${esc(p.name)} — ${p.id}</option>`).join("");

let lastPhoto = null;
let frontTexture = null;
let photoRequest = 0;
function resetDraft() {
  photoRequest++;
  lastPhoto = null;
  state.kit = state.decals = state.traced = frontTexture = null;
  r_current_mmpp = 0;
  $("#useTexture").checked = false;
  $("#textureOption").hidden = true;
  state.id = newFrameId();
  state.name = "";
  $("#frameName").value = "";
  $("#frameSKU").value = "";
  $("#refWrap").hidden = true;
  $("#photoPreview").hidden = true;
  $("#photoOut").textContent = "";
  $("#kitOut").textContent = "";
  $("#productSelect").value = "";
  setDraftEnabled(true);
}
function setDraftEnabled(enabled) {
  for (const id of ["#btnCatalog", "#btnJson", "#btnTryOn", "#btnGlb", "#btnPng"]) $(id).disabled = !enabled;
}
const KEYS = ["shape", "style", "material", "lensW", "lensH", "dbn", "templeLen", "rimW", "rimT", "bevel", "baseCurve", "pantoDeg", "splayDeg", "templeW", "templeT", "earDrop", "bridgeDrop", "bridgeArch", "doubleBridge", "highBridge", "nosePads", "hinge", "endpiece", "catAmp", "catWidth", "teardrop", "nasalNotch", "topWide", "exp", "depth", "lensTiltDeg"];
function currentProduct() {
  const s = effectiveSpec();
  const sku = $("#frameSKU").value.trim();
  const out = { id: sku || state.id, sku: sku || state.id, name: $("#frameName").value.trim() || state.name || sku || "فریم سفارشی", shape: s.shape, style: s.style, material: s.material, size: `${Math.round(s.lensW || 52)}□${Math.round(s.dbn)}-${Math.round(s.templeLen || 145)}`, lensH: +(s.lensH || 0).toFixed(1) };
  for (const k of KEYS) if (s[k] !== undefined && s[k] !== null) out[k] = s[k];
  if (state.traced?.lensPathR) {
    out.source = state.kit ? "photo-kit" : "photo";
  }
  out.spec = { ...s };
  out.modelAssetStatus = out.source === "photo-kit" ? "photo-derived" : "procedural-preview";
  out.lensHSource = "estimated";
  if (out.spec.lensPathR) delete out.spec.lensPath;
  if (state.decals) out.decals = portableDecals(state.decals);
  out.finish = state.finish;
  out.color = state.color;
  out.metalColor = state.metalColor;
  out.lens = state.lens;
  out.colors = [{ name: "", color: state.color, metalColor: state.metalColor }];
  return out;
}

let tryOnPreview;
async function preview(products) {
  try {
    const { init } = await import("../plugin.js");
    if (tryOnPreview) await tryOnPreview.setProducts(products);
    else tryOnPreview = init({
      mode: "overlay", lang: "fa", products, deepLink: false,
      baseURL: new URL(".", location.href).href.replace(/\/$/, ""),
      brand: { name: "پرو عینک" }, features: { cart: false, faceScan: true },
    });
    tryOnPreview.select(products[0].id);
    tryOnPreview.open();
  } catch (error) {
    toast("پرو باز نشد. " + error.message);
  }
}
$("#btnTryOn").onclick = () => preview([currentProduct()]);
$("#btnJson").onclick = () => download("frame.json", JSON.stringify(currentProduct(), null, 2), "application/json");

function libraryMessage(message) {
  $("#libraryStatus").textContent = message;
  toast(message);
}

function showLibrary() {
  const box = $("#savedFrames");
  let list = [];
  try { list = savedFrames(); }
  catch { $("#libraryStatus").textContent = "ذخیرهٔ محلی در دسترس نیست. از خروجی JSON فریم استفاده کنید."; }
  $("#savedCount").textContent = "· " + PersianDigits(list.length);
  for (const id of ["#btnSaved", "#btnBatch", "#btnMerge"]) $(id).disabled = !list.length;
  box.innerHTML = list.map(p => `<div class="savedItem">
    <button class="btn" type="button">پرو · ${esc(p.name)} <bdi dir="ltr">${esc(p.id)}</bdi></button>
    <button class="btn" type="button" aria-label="حذف ${esc(p.name)}">حذف</button></div>`).join("");
  Array.from(box.children).forEach((row, i) => {
    const product = list[i];
    row.firstElementChild.onclick = () => preview([product, ...list.filter(p => p !== product)]);
    row.lastElementChild.onclick = () => {
      if (!confirm("«" + product.name + "» از این مرورگر حذف شود؟")) return;
      try { removeFrame(product.id); showLibrary(); }
      catch { libraryMessage("حذف انجام نشد."); }
    };
  });
  $("#btnSaved").onclick = () => preview(list);
  $("#btnBatch").onclick = () => exportList(list);
  $("#btnMerge").onclick = () => exportList(list, true);
}

$("#btnCatalog").onclick = () => {
  try {
    const p = currentProduct();
    if (savedFrames().some(item => item.id === p.id) && !confirm("مدل قبلی با کد " + p.id + " جایگزین شود؟")) return;
    saveFrame(p);
    if (state.kit) {
      for (const key of Object.keys(kitPhotos)) kitPhotos[key] = null;
    }
    showLibrary();
    libraryMessage("«" + p.name + "» در این مرورگر ذخیره شد.");
  } catch {
    libraryMessage("ذخیره نشد. فضای مرورگر را بررسی کنید یا JSON فریم را دانلود کنید.");
  }
};
window.addEventListener("storage", showLibrary);
async function exportList(list, includeStore = false) {
  try {
    let base = [];
    if (includeStore) {
      const response = await fetch("./products.json", { cache: "no-store" });
      if (!response.ok) throw new Error("فهرست سایت بارگیری نشد.");
      base = await response.json();
    }
    const result = mergedCatalog(base, list);
    download("products.json", JSON.stringify(result), "application/json");
    libraryMessage(PersianDigits(result.products.length) + " مدل برای دانلود آماده شد.");
  } catch (e) { libraryMessage(e.message); }
}

$("#btnGlb").onclick = () => {
  const bytes = exportGLB(effectiveSpec(), { name: currentProduct().name, color: state.color, metalColor: state.metalColor, lens: state.lens, finish: state.finish });
  const blob = new Blob([bytes], { type: "model/gltf-binary" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = (state.name || "frame").replace(/\s+/g, "-") + ".glb";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast("GLB آماده شد · " + (bytes.length / 1024).toFixed(0) + "KB");
};
$("#btnPng").onclick = () => {
  if (rebuildReq) {
    cancelAnimationFrame(rebuildReq);
    rebuildReq = 0;
    rebuildNow();
  }
  frameCam();
  renderer.render(scene, camera);
  const a = document.createElement("a");
  a.href = canvas.toDataURL("image/png");
  a.download = (state.name || "frame").replace(/\s+/g, "-") + ".png";
  a.click();
};
const PHOTO_MAX = 1600;
const PersianDigits = (v) => String(v).replace(/\d/g, (d) => "۰۱۲۳۴۵۶۷۸۹"[d]);
const clampNum = (v, a, b) => Math.max(a, Math.min(b, Number(v) || a));

/** تصویر را به بومِ کوچک و قابل‌خواندن تبدیل می‌کند */
async function toImageData(file, max = PHOTO_MAX) {
  const img = new Image();
  await new Promise((ok, no) => {
    img.onload = () => { URL.revokeObjectURL(img.src); ok(); };
    img.onerror = () => { URL.revokeObjectURL(img.src); no(new Error("خواندن تصویر ناموفق بود")); };
    img.src = URL.createObjectURL(file);
  });
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.max(8, Math.round(img.naturalWidth * k));
  cv.height = Math.max(8, Math.round(img.naturalHeight * k));
  const ctx = cv.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  return { data: ctx.getImageData(0, 0, cv.width, cv.height), cv, img };
}

/** اندازه‌های بیرونی را برای نمایش جمع می‌کند */
function sizeRow(label, value, unit = "mm") {
  return `<tr><td>${label}</td><td>${PersianDigits(value)}${unit ? " " + unit : ""}</td></tr>`;
}

/** پیش‌نمایش: عکسِ پردازش‌شده + خطِ ترسیم‌شدهٔ دو عدسی + خطِ پل */
function drawPreview(r) {
  const out = $("#photoPreview");
  const ov = traceOverlay(r);
  if (!ov) {
    out.hidden = true;
    return;
  }
  const { imageData } = ov;
  const k = Math.min(1, 720 / Math.max(imageData.width, imageData.height));
  out.width = Math.max(8, Math.round(imageData.width * k));
  out.height = Math.max(8, Math.round(imageData.height * k));
  out.hidden = false;
  const ctx = out.getContext("2d");
  const full = document.createElement("canvas");
  full.width = imageData.width;
  full.height = imageData.height;
  // برخی مرورگرها/بسته‌بندی، شیء ImageData را از ریگم دیگر می‌دهند؛ دوباره می‌سازیم
  full.getContext("2d").putImageData(
    new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height),
    0,
    0,
  );
  ctx.drawImage(full, 0, 0, out.width, out.height);
  ctx.save();
  ctx.scale(k, k);
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = "#41e0c8";
  for (const path of [ov.right, ov.left].filter(Boolean))
    if (path.length > 1) {
      ctx.beginPath();
      ctx.moveTo(path[0].x, path[0].y);
      for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);
      ctx.closePath();
      ctx.stroke();
    }
  ctx.setLineDash([6, 5]);
  ctx.strokeStyle = "#ffb347";
  ctx.beginPath();
  ctx.moveTo(ov.split, ov.box.y0);
  ctx.lineTo(ov.split, ov.box.y1);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  ctx.fillStyle = "rgba(8,12,14,0.72)";
  ctx.fillRect(6, 4, 168, 18);
  ctx.fillStyle = "#41e0c8";
  ctx.font = "600 11px system-ui";
  ctx.fillText("خط ترسیم‌شدهٔ عدسی‌ها", 12, 17);
}

function photoWarnings(r) {
  const list = [];
  if (r.source === "rows") list.push("خط عدسی از سطرها تخمین زده شد؛ عکس را کمی نزدیک‌تر و بدون سایه بگیرید.");
  if (r.source === "silhouette")
    list.push("عدسی تیره/آینه‌ای است و داخل آن دیده نمی‌شود؛ اندازهٔ عدسی از روی لبهٔ بیرونی حدس زده شده و ممکن است ۲-۳ میلی‌متر خطا داشته باشد.");
  if (Math.abs(r.deskewDeg || 0) > 6)
    list.push("عکس تراز شد. مسیر دو عدسی را با عکس مقایسه کنید.");
  if ((r.symmetry ?? 1) < 0.97) list.push("عدسی چپ و راست هم‌اندازه نیستند (عکس سه‌رخ یا پرسپکتیو)؛ عدد پل را دستی وارد کنید.");
  if (r.match < 70) list.push("کیفیت ردیابی پایین است؛ پس‌زمینهٔ یکدست یا عکس PNG شفاف نتیجه را خیلی بهتر می‌کند.");
  if (!$("#sizeHint").value) list.push("عرض ۵۲ میلی‌متر فرض شده است. عدد روی دسته را وارد کنید.");
  return list.length ? `<div class="warnrow">${list.map((t) => "• " + t).join("<br>")}</div>` : "";
}

function applyPhotoResult(r) {
  const shape = guessShape(r.lensPath);
  const look = appearanceOf(r) || {};
  state.traced = { lensPath: r.lensPath, lensPathL: r.lensPathL, lensPathR: r.lensPathR };
  state.lens = look.lens || "clear";
  state.metalColor = "#c9a45e";
  state.spec = {
    style: "full", shape,
    lensW: +clampNum(r.lensW, 34, 70).toFixed(1),
    lensH: +clampNum(r.lensH, 20, 64).toFixed(1),
    dbn: +clampNum(r.dbn, 9, 26).toFixed(1),
    rimW: +clampNum(r.rimW, 1.2, 9).toFixed(1),
    material: look.material || "acetate",
    lens: look.lens || "clear",
  };
  if (r.templeLen) state.spec.templeLen = r.templeLen;
  if (look.color) {
    // رنگِ برداشته‌شده از عکس می‌ماند؛ فقط خانوادهٔ متریال/پرداخت هم‌خوان می‌شود
    state.color = look.color;
    state.finish = finishForLook(look);
    if (look.material === "metal" || look.material === "titanium" || look.material === "steel")
      state.metalColor = look.color;
  }
  // نمای سه‌رخِ روبه‌رو تا فریمِ تازه‌ساخته همان‌طور که در عکس است دیده شود
  state.yaw = -0.16;
  state.pitch = 0.1;
  state.dist = 1.02;
  setTurning(false);
  buildControls();
  rebuild();
  return { shape, look };
}

let r_current_mmpp = 0;

/** عکس دوم: نمای جانبی برای اندازه‌گیری طول دسته */
$("#photo2").onchange = async (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  try {
    const { data } = await toImageData(f, 900);
    const refPx = (parseFloat($("#sizeHint").value) || 52) / (r_current_mmpp || 0.2476);
    const side = templeFromSidePhoto(data, {
      armPx: refPx,
      templeLen: state.spec.templeLen,
      lensW: state.spec.lensW,
    });
    if (!side.ok) {
      toast("طول دسته از این عکس درنیامد؛ عکس دوم را از کنار و روی زمینهٔ ساده بگیرید.");
      return;
    }
    state.spec.templeLen = +clampNum(side.templeLen, 90, 180);
    buildControls();
    rebuild();
    toast(`طول دسته از عکس جانبی: ${PersianDigits(state.spec.templeLen)} میلی‌متر (اطمینان ${PersianDigits(side.confidence)}٪)`);
  } catch (err) {
    toast("عکس دوم خوانده نشد.");
  }
};

function frontCutout(result) {
  const { mask, imageData, w, box } = result._pixels;
  const { center, mmPerPx } = result.notes;
  const image = new ImageData(box.w, box.h);
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const i = (box.y0 + y) * w + box.x0 + x;
      if (!mask[i]) continue;
      const j = (y * box.w + x) * 4;
      for (let c = 0; c < 4; c++) image.data[j + c] = imageData.data[i * 4 + c];
    }
  }
  return {
    kind: "front", image, wMm: box.w * mmPerPx, hMm: box.h * mmPerPx,
    dxMm: (box.cx - center.x) * mmPerPx, dyMm: (center.y - box.cy) * mmPerPx,
  };
}
$("#useTexture").onchange = e => {
  state.decals = e.target.checked && frontTexture ? { front: frontTexture } : null;
  rebuild();
};
async function readFront(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  e.target.value = "";
  await loadFront(file);
}
async function loadFront(file) {
  let request = ++photoRequest;
  setDraftEnabled(false);
  $("#photoOut").textContent = "در حال تحلیل عکس…";
  $("#photoPreview").hidden = $("#refWrap").hidden = true;
  const isNew = !!lastPhoto || !!state.kit;
  $("#textureOption").hidden = true;
  lastPhoto = null;
  try {
    const got = await toImageData(file);
    if (request !== photoRequest) return;
    const name = $("#frameName").value, sku = $("#frameSKU").value;
    resetDraft();
    request = photoRequest;
    if (!isNew) { $("#frameName").value = name; $("#frameSKU").value = sku; }
    lastPhoto = got;
    updateFront();
  } catch {
    if (request !== photoRequest) return;
    setDraftEnabled(false);
    $("#photoOut").textContent = "عکس باز نشد. فایل JPG یا PNG دیگری انتخاب کنید.";
  }
}
$("#photo").onchange = $("#photoCamera").onchange = readFront;
$("#sampleFront").onclick = async () => {
  const request = photoRequest;
  try {
    const response = await fetch("./assets/samples/arvin-spiderman-v4.png");
    if (!response.ok) throw new Error();
    const sample = await response.blob();
    if (request === photoRequest) await loadFront(sample);
  } catch { toast("عکس نمونه در دسترس نیست."); }
};
for (const id of ["#sizeHint", "#dbnHint", "#photoMirror", "#photoDeskew"]) $(id).onchange = updateFront;
function updateFront() {
  if (!lastPhoto) return;
  const { data, img } = lastPhoto;
  const out = $("#photoOut");
  setDraftEnabled(false);
  $("#textureOption").hidden = true;
  $("#photoPreview").hidden = $("#refWrap").hidden = true;
  if (!$("#sizeHint").checkValidity() || !$("#dbnHint").checkValidity()) {
    out.textContent = "عرض باید ۳۴ تا ۷۰ و پل ۹ تا ۲۶ میلی‌متر باشد.";
    return;
  }
  const hint = parseFloat($("#sizeHint").value) || 52;
  const dbnHint = parseFloat($("#dbnHint").value) || undefined;
  const r = frameFromImage(data, {
    lensW: hint,
    dbn: dbnHint,
    mirror: $("#photoMirror").checked,
    deskew: $("#photoDeskew").checked,
  });
  r_current_mmpp = r.notes?.mmPerPx || 0;
  if (!r.ok) {
    out.innerHTML = `<div class="err"><b>خط عدسی از این عکس درنیامد</b> <small>(${esc(r.reason)})</small>
      <ul style="margin:6px 14px 0 0;padding:0;line-height:1.9">
        <li>عکس <b>تمام‌رخ از روبه‌رو</b> باشد (نه سه‌رخ یا تاشده)</li>
        <li>فریم تمام و بدون دست/سایهٔ شدید داخل کادر باشد</li>
        <li>نور یکنواخت؛ پس‌زمینهٔ سفید یا میز ساده بهترین است</li>
        <li>عکس PNG با پس‌زمینهٔ شفاف بیشترین دقت را می‌دهد</li>
      </ul></div>`;
    return;
  }
  // Only an enclosed lens gives us a clean cutout without covering the eyes.
  frontTexture = r.source === "holes" && r.match >= 70 ? frontCutout(r) : null;
  $("#textureOption").hidden = !frontTexture;
  state.decals = $("#useTexture").checked && frontTexture ? { front: frontTexture } : null;
  const { shape, look } = applyPhotoResult(r);
  setDraftEnabled(true);
  const rows = [
    sizeRow("عرض عدسی", r.lensW),
    sizeRow("ارتفاع عدسی", r.lensH),
    sizeRow("فاصلهٔ پل (DBL)", r.dbn),
    sizeRow("ضخامت فریم", r.rimW),
    sizeRow("عرض کل", r.totalWidth),
    sizeRow("طول دسته", r.templeLen),
    sizeRow("زاویهٔ تراز", r.deskewDeg, "°"),
    `<tr><td>تقارن دو عدسی</td><td>${PersianDigits(Math.round((r.symmetry || 1) * 100))}٪</td></tr>`,
    `<tr><td>کیفیت ردیابی</td><td>${PersianDigits(r.match)}٪</td></tr>`,
  ].join("");
  const srcLabel =
    r.source === "holes"
      ? "خط عدسی از داخل عکس"
      : r.source === "silhouette"
        ? "عدسی تیره — از لبهٔ بیرونی"
        : "تخمین سطری";
  const lookRow = look.color
    ? `<div class="swatchrow"><i style="background:${look.color}"></i><span>${esc(look.material)} / ${esc(look.finish)} · عدسی ${esc(look.lens)} (اطمینان ${PersianDigits(look.confidence)}٪)</span></div>`
    : "";
  out.innerHTML = `<div class="okrow"><b>${esc(shape)}</b><span>${srcLabel}</span></div>
    ${photoWarnings(r)}<details><summary>جزئیات اندازه‌گیری</summary><table>${rows}</table>${lookRow}</details>
    <div class="rowbtns"><button class="btn small" id="flatten">تبدیل به پارامتر (حذف مسیر دنبالی)</button></div>`;
  $("#flatten").onclick = () => {
    state.traced = state.decals = frontTexture = null;
    $("#textureOption").hidden = true;
    lastPhoto = null;
    buildControls();
    rebuild();
    out.innerHTML = `<div class="okrow"><span>به پارامترهای قالب تبدیل شد؛ حالا با اسلایدرها تنظیمش کن.</span></div>`;
  };
  drawPreview(r);
  const c2 = document.createElement("canvas");
  c2.width = 160;
  c2.height = Math.round((160 * img.naturalHeight) / img.naturalWidth);
  c2.getContext("2d").drawImage(img, 0, 0, c2.width, c2.height);
  $("#refImg").src = c2.toDataURL();
  $("#refWrap").hidden = false;
};

function setTurning(turn) {
  state.turn = turn;
  $("#toggleTurn").checked = turn;
  $("#viewTurn").textContent = turn ? "توقف چرخش" : "چرخش خودکار";
}
function setView(yaw) {
  setTurning(false);
  state.yaw = yaw;
  state.pitch = 0;
  state.dist = 1.08;
}
$("#viewFront").onclick = () => setView(0);
$("#viewSide").onclick = () => setView(Math.PI / 2);
$("#viewTurn").onclick = () => setTurning(!state.turn);
$("#toggleTurn").onchange = (e) => setTurning(e.target.checked);
$("#toggleGround").onchange = (e) => (ground.visible = e.target.checked);
$("#bg").oninput = (e) => {
  state.bg = e.target.value;
  document.body.style.setProperty("--bg", state.bg);
};
canvas.addEventListener("pointerdown", (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  const x0 = e.clientX,
    y0 = e.clientY,
    yaw0 = state.yaw,
    p0 = state.pitch;
  const move = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    if (state.turn) setTurning(false);
    state.yaw = yaw0 + (ev.clientX - x0) / 180;
    state.pitch = Math.max(-1.2, Math.min(1.2, p0 - (ev.clientY - y0) / 260));
  };
  const up = (ev) => {
    if (ev.pointerId !== e.pointerId) return;
    window.removeEventListener("pointercancel", up);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  state.dist = Math.max(0.62, Math.min(2.4, state.dist + e.deltaY / 900));
});
addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.target?.closest?.("button,summary,virtual-tryon")) return;
  const tag = e.target && e.target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
  if (e.key.toLowerCase() === "g") $("#btnGlb").click();
  if (e.key.toLowerCase() === "j") $("#btnJson").click();
  if (e.key === " ") {
    e.preventDefault();
    setTurning(!state.turn);
  }
});

function toast(msg) {
  const d = document.createElement("div");
  d.className = "toast";
  d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2800);
}
function download(name, text, mime) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

/* URL: ?p=AR-104 برای لینک‌کردن محصول */
const pid = new URLSearchParams(location.search).get("p");
if (pid && CATALOG.some((p) => p.id === pid)) {
  const p = CATALOG.find((x) => x.id === pid);
  state.spec = toEngineSpec(p);
  state.color = p.colors?.[0]?.color || state.color;
  state.finish = p.finish || state.finish;
  state.lens = p.lens || "clear";
  state.name = p.name;
  $("#productSelect").value = pid;
}
$("#productSelect").onchange = (e) => {
  const p = CATALOG.find((x) => x.id === e.target.value);
  if (p) document.querySelector(`[data-p="${p.id}"]`)?.click();
};
showLibrary();
buildPresets();
buildControls();
rebuildNow();
void resample;
void smoothPts;
void lensOutline;
void buildFrame;

/* ── خط تولیدِ ۳ عکس (kit.js) — همان موتورِ build.html، در خودِ استودیو ──── */
const kitPhotos = { front: null, templeR: null, templeL: null };
const pendingKit = new Map();
async function kitLoad(input, key) {
  const file = input.files?.[0];
  if (!file) return;
  pendingKit.set(key, file);
  kitPhotos[key] = null;
  $("#btnKit").disabled = true;
  setDraftEnabled(false);
  $("#kitOut").textContent = "در حال خواندن عکس…";
  try {
    const { data } = await toImageData(file, 1600);
    if (pendingKit.get(key) !== file) return;
    kitPhotos[key] = data;
    const names = { front: "جلو", templeR: "دستهٔ راست", templeL: "دستهٔ چپ" };
    $("#kitOut").textContent = "دریافت شد · " + Object.keys(names).filter(k => kitPhotos[k]).map(k => names[k]).join("، ");
    input.value = "";
  } catch (e) {
    if (pendingKit.get(key) === file) $("#kitOut").textContent = "عکس باز نشد. دوباره انتخاب کنید.";
  } finally {
    if (pendingKit.get(key) === file) pendingKit.delete(key);
    $("#btnKit").disabled = pendingKit.size > 0;
  }
}
for (const [sel, key] of [["#kitFront", "front"], ["#kitTR", "templeR"], ["#kitTL", "templeL"]]) {
  const el = $(sel);
  if (el) el.onchange = () => kitLoad(el, key);
  const camera = $(sel + "Camera");
  if (camera) camera.onchange = () => kitLoad(camera, key);
}

function kitReportHtml(kit) {
  const m = kit.report.measured;
  const s = kit.spec;
  const rows = [
    ["اندازه", `${Math.round(s.lensW)}□${Math.round(s.dbn)}-${Math.round(s.templeLen)}`],
    ["ارتفاع عدسی", m.lensH + " mm"],
    ["ضخامت رینگ", m.rimW + " mm"],
    ["پهنای کل", m.totalWidth + " mm"],
    ["قالب", s.shape],
    ["جنس / پرداخت", `${s.material} · ${s.finish}`],
    ["طول دسته", s.templeLen + " mm"],
    ["افتِ پشت گوش", s.earDrop + " mm"],
  ];
  const temples = [];
  for (const [label, p] of [["راست", kit.report.temples.right], ["چپ", kit.report.temples.left]])
    if (p) temples.push(`<tr><td>دستهٔ ${label}</td><td>${p.lengthMm}mm · اطمینان ${p.confidence}٪</td></tr>`);
  const qa = kit.qa
    .map((q) => `<div class="warnrow" style="border-color:${q.level === "fail" ? "#ff6b6b" : q.level === "warn" ? "#ffb347" : "#41e0c8"}">• ${esc(q.title)} — ${esc(q.detail)}</div>`)
    .join("");
  const fixes = kitFixes(kit)
    .map((f) => {
      if (f.kind === "action") return `<button class="btn mini" data-kfix="${f.id}">${esc(f.label)}</button>`;
      if (f.kind === "select")
        return `<label>${esc(f.label)}<select class="mini" data-kfix="${f.id}">${f.options
          .map(([v, l]) => `<option value="${esc(v)}"${v === f.value ? " selected" : ""}>${esc(l)}</option>`)
          .join("")}</select></label>`;
      if (f.kind === "color")
        return `<label>${esc(f.label)}<input type="color" class="mini" data-kfix="${f.id}" value="${esc(f.value)}" /></label>`;
      return `<label>${esc(f.label)}<input type="number" class="mini" data-kfix="${f.id}" min="${f.min}" max="${f.max}" step="${f.step}" value="${f.value}" /></label>`;
    })
    .join("");
  return (
    `<table>${rows.map(([a, b]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join("")}${temples.join("")}</table>` +
    qa +
    `<div class="inline" style="margin-top:8px">${fixes}</div>`
  );
}

function runKit() {
  if (!kitPhotos.front) return toast("اول عکسِ تمام‌جبهه را بده");
  const kit = buildFrameKit(kitPhotos, {
    lensW: +$("#sizeHint")?.value || undefined,
    dbn: +$("#dbnHint")?.value || undefined,
    name: state.name || undefined,
    mirrorFront: $("#photoMirror")?.checked,
    deskew: $("#photoDeskew")?.checked !== false,
  });
  if (!kit.ok) {
    setDraftEnabled(false);
    $("#kitOut").innerHTML = `<div class="warnrow">• ساخت ناموفق: ${esc(kit.reason || "؟")}</div>`;
    return toast("ساخت ناموفق");
  }
  const name = $("#frameName").value, sku = $("#frameSKU").value;
  resetDraft();
  $("#frameName").value = name;
  $("#frameSKU").value = sku;
  state.kit = kit;
  state.spec = { ...kit.spec };
  for (const key of ["lensPath", "lensPathL", "lensPathR"]) delete state.spec[key];
  state.traced = { lensPath: kit.spec.lensPath, lensPathL: kit.spec.lensPathL, lensPathR: kit.spec.lensPathR };
  state.color = kit.spec.color || state.color;
  state.finish = kit.spec.finish || state.finish;
  state.lens = kit.spec.lens || state.lens;
  state.decals = $("#kitDecals")?.checked === false ? null : kit.decals;
  buildControls();
  rebuildNow();
  $("#kitOut").innerHTML = kitReportHtml(kit);
  bindKitFixes(kit);
  if (matchMedia("(max-width: 900px) and (min-height: 521px)").matches) canvas.scrollIntoView({block:"start"});
  toast("مدل از عکس ساخته شد");
}
function bindKitFixes(kit) {
  for (const el of document.querySelectorAll("[data-kfix]")) {
    const id = el.dataset.kfix;
    const apply = () => {
      const val = el.tagName === "BUTTON" ? true : el.tagName === "SELECT" || el.type === "color" ? el.value : +el.value;
      applyFix(kit, { [id]: val });
      state.kit = kit;
      state.traced = { lensPath: kit.spec.lensPath, lensPathL: kit.spec.lensPathL, lensPathR: kit.spec.lensPathR };
      Object.assign(state.spec, {
        lensW: kit.spec.lensW,
        dbn: kit.spec.dbn,
        templeLen: kit.spec.templeLen,
        templeW: kit.spec.templeW,
        earDrop: kit.spec.earDrop,
        rimW: kit.spec.rimW,
      });
      state.color = kit.spec.color || state.color;
      state.finish = kit.spec.finish || state.finish;
      state.spec.material = kit.spec.material;
      state.spec.lensH = kit.spec.lensH;
      buildControls();
      rebuildNow();
      $("#kitOut").innerHTML = kitReportHtml(kit);
      bindKitFixes(kit);
      toast("اصلاح اعمال شد");
    };
    if (el.tagName === "BUTTON") el.onclick = apply;
    else el.onchange = apply;
  }

}
if ($("#btnKit")) $("#btnKit").onclick = runKit;
if ($("#kitDecals"))
  $("#kitDecals").onchange = (e) => {
    state.decals = e.target.checked ? state.kit?.decals || null : null;
    rebuildNow();
  };
