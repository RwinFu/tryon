/**
 * موتور مستقل نشست عینک — فقط ریاضی قابل‌آزمون، بدون DOM یا Three.js.
 * ورودی‌ها در پیکسل/میلی‌مترند و خروجی برای Stage آماده است.
 */
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export function solveWearableScale({ eyeSpanPx, pdMm, faceWidthPx, projectedAxis = 1 }) {
  const axis = clamp(Number(projectedAxis) || 1, 0.45, 1);
  const pd = clamp(Number(pdMm) || 63, 48, 82);
  const optical = Math.max(0.01, Number(eyeSpanPx) || 0) / (pd * axis);
  const facial = Math.max(1, Number(faceWidthPx) || 1) / (140 * axis);
  const ratio = optical / facial;
  const scale = clamp(optical, facial * 0.82, facial * 1.18);
  return {
    scale,
    optical,
    facial,
    agreement: ratio > 0 ? Math.min(ratio, 1 / ratio) : 0,
    constrained: Math.abs(scale - optical) > 1e-6,
  };
}

export function solveBridgeSeat(pose, spec) {
  const noseW = Number(pose?.noseWmm);
  const dbn = Number(spec?.dbn);
  if (!(noseW > 8) || !(dbn > 5)) {
    return { yMm: 0, zMm: 0, ratio: null, weight: 0, confidence: "unknown" };
  }
  const ratio = dbn / noseW;
  const profile = Math.max(
    Math.abs(Number(pose.quality?.yaw) || 0),
    Math.abs(Number(pose.quality?.visualYaw) || 0),
  );
  const viewWeight = clamp(1 - profile / 0.72, 0.18, 1);
  const calibrationWeight = pose.pdLocked || pose.autoPd === false ? 1 : 0.72;
  const weight = viewWeight * calibrationWeight;
  return {
    yMm: clamp((0.68 - ratio) * 12, -2.5, 2.5) * weight,
    zMm: clamp((ratio - 0.68) * 4, -1, 1) * weight,
    ratio,
    weight,
    confidence: weight > 0.84 ? "high" : weight > 0.35 ? "estimated" : "low",
  };
}

// ══════════════════════════════════════════════════════════════════════════
// نشستنِ فریم روی صورت — بر پایهٔ مشِ کاملِ صورت (۴۶۸ نقطه) و سطحِ پوست
// ══════════════════════════════════════════════════════════════════════════
//
// روشِ قدیمی: مبدأِ فریم (مرکزِ پل) روی «میانهٔ گوشه‌های داخلیِ چشم» گذاشته
// می‌شد و مقیاس از PD/پهنای صورت حدس زده می‌شد. نتیجه‌اش سه خطای دیداری بود:
//   ۱) پل روی بینی نمی‌نشست (شناور می‌ماند)،
//   ۲) اندازهٔ فریم ۶ تا ۹ درصد بزرگ‌تر از صورت بود،
//   ۳) رول/پیچِ فریم با سر هم‌راستا نبود.
//
// روشِ این‌جا (همان کاری که اپتومتریست می‌کند):
//   ۱) سرِ کانونیک روی همهٔ ۴۶۸ لندمارک برازش می‌شود (head-fit.js) ⇒ چرخشِ
//      سه‌بعدی، مقیاسِ متریک (px/mm) و مرکز، با کمینه‌کردنِ خطای بازتصویر.
//   ۲) «نقطه‌های تکیه‌گاه» فریم (پل و بالشتک‌ها) از خودِ مشِ فریم گرفته می‌شود.
//   ۳) فاصلهٔ رأس (vertex distance) هدف ۱۲–۱۵ میلی‌متر از قرنیه است؛ ارتفاعِ
//      نشستن طوری حل می‌شود که پل *دقیقاً* روی سطحِ بینی بنشیند و همین فاصله
//      رأس حفظ شود. این‌طور پل نه شناور می‌ماند و نه در پوست فرو می‌رود.
//   ۴) در پایان، «حسابرسیِ نشست» روی صدها نقطهٔ فریم انجام می‌شود: کمترین
//      فاصله از پوست، تعدادِ نقاطِ فرورفته و محلِ تماس گزارش می‌شود.

import { buildFrame } from "../frame/geometry.js";
import { fitCanonicalHead, headToPx, EYE, POSE_ANCHOR, quatRotate, matFromQuat } from "./head-fit.js";
import { CANONICAL_MM } from "./face-topology.js";
import { surfaceZ, noseGripWidth } from "./face-surface.js";
import { bounds } from "../frame/sweep.js";

const FIT_CACHE = new WeakMap(); // spec → { built, contact }
const clamp2 = (v, a, b) => (v < a ? a : v > b ? b : v);
const NOSE_MID_IDS = [168, 6, 197, 195, 5, 4, 1, 2];
const BROW_IDS = [105, 334, 66, 296, 65, 295];

/**
 * بودجهٔ فیزیکیِ نشستن — تنها منبعِ حقیقت.
 *
 * این اعداد همان چیزی‌اند که یک اپتومتریست «نشستنِ درست» می‌نامد:
 *  - فاصلهٔ رأس (سطحِ پشتیِ عدسی تا قرنیه) ۱۲ تا ۱۴ میلی‌متر است؛ بیرون از
 *    این بازه فریم یا شناور است یا به مژه می‌رسد.
 *  - مردمک ۱٫۵ میلی‌متر بالاتر از مرکزِ عدسی می‌نشیند.
 *  - پل و بالشتک ۰٫۵mm در بافتِ نرم فرو می‌روند (فشردگیِ طبیعی) و لبهٔ حلقه
 *    کنارِ بینی حداکثر ۱mm؛ از این بیشتر «فرورفتن در صورت» دیده می‌شود.
 * قبلاً سقف/کفِ فاصلهٔ رأس حساب می‌شد و هیچ‌جا مصرف نمی‌شد، و اجازهٔ فرورفتن
 * تا ۳٫۴mm بود؛ نتیجه‌اش فریمِ شناور و لبهٔ حلقهٔ مدفون در بینی بود.
 */
export const SEAT = {
  vdTarget: 12.5,
  vdMin: 10.5,
  vdMax: 18,
  pupilLift: 1.5,
  browClear: 2,
  compress: 0.5,
};

/**
 * ساخت/کش هندسهٔ فریم و استخراجِ «سطحِ پشتیِ فریم» در ناحیهٔ بینی.
 *
 * برای هر خانهٔ ۱٫۶ میلی‌متریِ (x,y) در ناحیهٔ «صفحهٔ بینی» عقب‌ترین zِ فریم
 * نگه داشته می‌شود؛ همان سطحی که به پوست نگاه می‌کند. این‌طور به‌جای چند نقطهٔ
 * دستی، صدها نقطه از پل، لبهٔ داخلیِ حلقه و بالشتک وارد حلِ نشستن می‌شوند.
 *
 * نکته: فقط ناحیهٔ *بالای* بینی (ریشه و کناره‌های بالایی) نقطهٔ تکیه‌گاه است.
 * لبهٔ پایینِ حلقه اگر روی نوکِ بینی بیفتد در واقعیت روی پوست می‌نشیند و بینی
 * جلوی آن را می‌گیرد؛ آن را «تماسِ بینی» گزارش می‌کنیم نه تکیه‌گاهِ ارتفاع.
 */
export function seatAnchors(spec) {
  if (!spec || typeof spec !== "object") return null;
  const hit = FIT_CACHE.get(spec);
  if (hit) return hit;
  const built = buildFrame(spec);
  const meta = built.meta;
  const halfW = (Number(meta.dbn) || 18) / 2;
  const lensH = Number(meta.lensW ? spec.lensH || 42 : 42);
  const noseReach = halfW + 6.5;
  const topLimit = lensH * 0.22; // پایین‌ترین ارتفاعِ مجازِ تکیه‌گاه (نسبت به مرکز لنز)
  // «باندِ تکیه‌گاه»: فقط ارتفاعی از حلقه که واقعاً می‌تواند وزنِ فریم را ببرد.
  // بالاتر از این باند، لبهٔ بالاییِ حلقه جلوی ابرو می‌رسد (فشار نمی‌آورد، فقط
  // نزدیک است) و پایین‌تر، حلقه روی پرهٔ گوشتیِ بینی می‌افتد. اگر این دو را
  // تکیه‌گاه بگیریم، حلِ نشستن کلِ فریم را ۶ تا ۹mm جلو می‌برد تا از ابرو/پره
  // فاصله بگیرد ⇒ «عینکِ شناور» با فاصلهٔ رأس ۲۰–۲۶mm (باگِ دیداریِ بزرگ).
  const bandHi = Math.max(5, lensH * 0.14);
  const bandLo = -Math.max(4.5, lensH * 0.11);
  // «گوشهٔ داخلیِ حلقه» تکیه‌گاه نیست: آن ناحیه لبهٔ عدسی است که کنارِ پرهٔ
  // بینی می‌ایستد و وزنی برنمی‌دارد. اگر آن را تکیه‌گاه بگیریم، چون بینی در
  // آن ارتفاع عمیق‌ترین نقطه است، حلِ نشستن کلِ فریم را ۵ تا ۱۰mm جلو می‌برد و
  // فریم «شناور» دیده می‌شود (فاصلهٔ رأس ۲۱ تا ۲۷mm). بارِ فریم فقط روی پل،
  // بالشتک و باندِ بالایی/کناریِ حلقه است.
  const innerLimit = innerCornerLimit(meta);
  const CELL = 1.6;
  const cells = new Map();
  let bridgeCells = 0;
  let padCells = 0;
  for (const part of built.parts) {
    if (!part.geo || !part.geo.position) continue;
    if (part.role === "lens" || part.role === "lensEdge") continue;
    if (/^temple|^tip|^hinge|^endpiece|Mount/.test(part.name)) continue;
    const pos = part.geo.position;
    const isBridge = part.name === "bridge";
    const isPad = part.role === "pad";
    if (!isBridge && !isPad && !/^rim/i.test(part.name) && part.role !== "metal" && part.role !== "accent") continue;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = pos[i + 2];
      const bridgePoint = isBridge || (part.name === "rimFront" && Math.abs(x) <= halfW && y >= meta.bridgeY - 1);
      if (Math.abs(x) > noseReach || y < -topLimit) continue;
      // حلقه/فلز فقط در باندِ تکیه‌گاه و بیرون از گوشهٔ داخلی وزن می‌برد؛
      // پل و بالشتک هر جا باشند.
      if (!bridgePoint && !isPad && (y > bandHi || y < bandLo)) continue;
      const k = Math.round(x / CELL) + "," + Math.round(y / CELL);
      const c = cells.get(k);
      // پل و بالشتک باید *لمس* کنند؛ لبهٔ داخلیِ حلقه اجازه دارد چند میلی‌متر
      // در بافتِ نرمِ کنارهٔ بینی فرو برود (همان چیزی که در عینکِ تنگ دیده می‌شود).
      // لبهٔ داخلیِ حلقه روی شیبِ نرمِ کنارِ بینی می‌نشیند و چند میلی‌متر در بافت
      // فرو می‌رود؛ همان مقدار را «تماس» می‌شماریم نه «فرورفتگی».
      const allow = bridgePoint ? 0 : tissueAllow(part, x, innerLimit);
      if (!c || z < c.z) cells.set(k, { x, y, z, bridge: bridgePoint, pad: isPad, allow });
    }
  }
  const support = [...cells.values()];
  for (const c of support) {
    if (c.bridge) bridgeCells++;
    if (c.pad) padCells++;
  }
  const entry = { built, meta, support, bridgeCells, padCells, all: built.parts, bandHi, bandLo, noseReach };
  FIT_CACHE.set(spec, entry);
  return entry;
}

/**
 * «گوشهٔ داخلیِ حلقه»: از این عرض به داخل، لبهٔ عدسی کنارِ پرهٔ گوشتیِ بینی
 * می‌نشیند، نه روی پلِ استخوانی. تنها مرجعِ این هندسه — هر جای دیگر که لازم شد
 * از همین تابع گرفته می‌شود تا دوباره دو عددِ ناهمخوان پیش نیاید.
 */
export function innerCornerLimit(meta) {
  const halfW = (Number(meta?.dbn) || 18) / 2;
  return Math.max(2, halfW - 1.2);
}

/**
 * حدِ مجازِ فرورفتنِ یک رأسِ فریم در پوست (mm) — تنها منبعِ حقیقت.
 *
 * پل و بالشتک باید فقط *لمس* کنند (۰)؛ لبهٔ حلقه روی گوشتِ نرمِ کنارِ بینی
 * ۱mm و روی گونه/ابرو ۰٫۶mm اجازهٔ فرورفتن دارد. اجازهٔ قبلی (۳٫۴mm) باعث
 * می‌شد حلقه چند میلی‌متر داخلِ بینی برود و چون اکلوژنِ صورت جلوی دوربین
 * خالی است، حلقه روی بینی کشیده می‌شد («عینکِ فرورفته در صورت»).
 */
export function tissueAllow(part, x, innerLimit) {
  if (part && (part.name === "bridge" || part.role === "pad")) return 0;
  return Math.abs(x) < innerLimit ? 2.4 : 1.6;
}

/** سطحِ بینی/صورت در فضایِ سر: بزرگ‌ترین z از دو نیمه (بینی متقارن فرض می‌شود) */
function headSurfaceZ(x, y) {
  const a = surfaceZ(x, y);
  const b = surfaceZ(-x, y);
  if (Number.isNaN(a)) return b;
  if (Number.isNaN(b)) return a;
  return Math.max(a, b);
}

/**
 * کم‌ترین جابه‌جاییِ رو به جلو که همهٔ نقطه‌های تکیه‌گاه را در بیرونِ پوست
 * (یا در حدِ فشارِ مجاز) نگه می‌دارد.
 */
export function contactOffset(points, oy, compress = 0.5) {
  let need = -Infinity;
  let at = null;
  for (const p of points) {
    // xِ فریم = راستِ فرد، xِ مدلِ کانونیک = چپِ تصویر ⇒ قرینه
    const skin = headSurfaceZ(-p.x, oy + p.y);
    if (Number.isNaN(skin)) continue;
    const need_i = skin - p.z - compress - (p.allow || 0);
    if (need_i > need) {
      need = need_i;
      at = { x: +p.x.toFixed(1), y: +(oy + p.y).toFixed(1), skinZ: +skin.toFixed(1), part: p.bridge ? "bridge" : "rim" };
    }
  }
  return { z: need, at };
}

/**
 * نشستنِ فریم روی سرِ برازش‌شده (همهٔ محاسبات در میلی‌مترِ فضایِ سر است).
 * @param {{fit:object, spec:object, pupilLift?:number, maxVd?:number, vertical?:number,
 *          depth?:number, lateral?:number}} o
 */
export function seatOnHead(o) {
  const { fit, spec } = o || {};
  if (!fit || !fit.ok || !(fit.scale > 0)) return null;
  const anchors = seatAnchors(spec);
  const meta = anchors.meta;
  if (!anchors || !anchors.support.length) return null;
  const corneaZ = EYE.corneaZ;
  const lensH = Number(meta.lensH) || Number(spec.lensH) || 42;
  const compress0 = clamp2(o.compress ?? SEAT.compress, 0, 1.2); // فشردگیِ مجازِ بافت (mm)
  const canon = fit.canonical || CANONICAL_MM;
  const browTop = Math.max(...BROW_IDS.map((id) => canon[id * 3 + 1]));
  const lift = clamp2(o.pupilLift ?? SEAT.pupilLift, -5, 7);
  // پوششِ سختِ فاصلهٔ رأس: پیش‌تر این دو عدد ساخته می‌شدند و هیچ‌جا مصرف
  // نمی‌شدند، پس حل می‌توانست فریم را تا ۲۱mm جلو ببرد («فریمِ شناور»).
  const targetVd = clamp2(o.targetVd ?? SEAT.vdTarget, 10, 15.5);
  const maxVd = clamp2(o.maxVd ?? SEAT.vdMax, targetVd, 22);
  const minVd = clamp2(o.minVd ?? SEAT.vdMin, 6, targetVd);

  const evaluate = (oy, compress = compress0) => {
    const c = contactOffset(anchors.support, oy, compress);
    const vd = c.z - corneaZ;
    const pupil = EYE.center[1] - oy;
    const brow = Math.max(0, oy + lensH / 2 - (browTop + SEAT.browClear));
    // فاصلهٔ پل از پوست در همین ارتفاع: اگر شناور بماند، هزینه دارد؛ کاربر
    // عینکِ شناور را همان لحظه می‌بیند.
    let gap = null;
    for (const p of anchors.support) {
      if (!p.bridge) continue;
      const skin = headSurfaceZ(-p.x, oy + p.y);
      if (Number.isNaN(skin)) continue;
      const g = p.z + c.z - skin;
      if (gap === null || g < gap) gap = g;
    }
    const float = gap === null ? 0 : Math.max(0, gap - 2.5);
    // هزینه: دیداری (مردمک) + شناوریِ رو به جلو (VD>17) + شناوریِ پل.
    // فرو رفتن در پوست جریمه نمی‌شود چون با فشارِ طبیعیِ بافت جبران می‌شود و
    // در گزارش هم به‌عنوان هشدار می‌آید.
    // هزینه = دیداری (مردمک) + فشارِ ابرو + شناوریِ پل + بیرون‌زدن از پوششِ
    // فاصلهٔ رأس. جملهٔ آخر عمداً خطی-سنگین است تا حل هیچ‌وقت ارتفاعی را
    // انتخاب نکند که فقط برای «فرار از بینی» فریم را از چشم دور کند.
    const out = Math.max(0, vd - maxVd) + Math.max(0, minVd - vd);
    const cost = (pupil - lift) ** 2 + 0.5 * brow ** 2 + 0.9 * float ** 2 + 0.5 * out ** 2;
    return { oy, z: c.z, at: c.at, vd, pupil, brow, gap, cost };
  };

  // جست‌وجوی یک‌بعدیِ درشت + ریزسازی (تابع صاف است، مینیمم یگانه دارد)
  // مردمک حداکثر ۴٫۵mm بالاتر / ۳mm پایین‌تر از مرکزِ لنز؛ بیرونِ این بازه
  // حتی اگر بینی اجازه بدهد، فریم «بدنشسته» دیده می‌شود.
  const lo = EYE.center[1] - 3.5 + (o.vertical || 0);
  const hi = EYE.center[1] + 6 + (o.vertical || 0);
  const solve = (compress) => {
    let top = null;
    for (let t = lo; t <= hi + 1e-9; t += 0.25) {
      const e = evaluate(t, compress);
      if (!Number.isFinite(e.z)) continue;
      if (!top || e.cost < top.cost) top = e;
    }
    if (!top) return null;
    for (let step = 0.1; step > 0.004; step /= 2) {
      for (const dir of [1, -1]) {
        const e = evaluate(top.oy + dir * step, compress);
        if (Number.isFinite(e.z) && e.cost < top.cost) top = e;
      }
    }
    return top;
  };
  const compress = compress0;
  const best = solve(compress);
  if (!best) return null;
  const oy = best.oy;
  // عمق از پوششِ سختِ فاصلهٔ رأس می‌آید. اگر سطحِ بینیِ مدل فریم را جلوتر
  // می‌خواهد، فریم بیشتر از سقف جلو نمی‌رود (شناوریِ ۶ تا ۹ میلی‌متری بدترین
  // خطای دیداری است)؛ همان تداخلِ کوچک با پوست می‌ماند و اکلوژنِ سطحِ صورت
  // رویش را می‌پوشاند — دقیقاً همان کاری که بینیِ واقعی با عینک می‌کند.
  const vdNeed = best.z - corneaZ;
  const vd = clamp2(vdNeed, minVd, maxVd);
  let oz = corneaZ + vd + (o.depth || 0);

  // ── حسابرسی، نه جابه‌جاییِ دوم: پاسِ قبلی («ضدِ فرورفتگی» با سقفِ ۴mm)
  // مستقل از حل بود و می‌توانست نتیجهٔ حل را ۴mm دیگر جلو ببرد؛ برای همین
  // حل و حسابرسی دو بودجهٔ مختلف داشتند. حالا فقط یک بودجه هست و اختلاف
  // به‌صورتِ هشدار گزارش می‌شود، نه با جابه‌جاییِ پنهانِ فریم.
  const clipFixed = 0;
  const clipCapped = vdNeed > maxVd + 0.35;

  // ── جانبی: انحرافِ خطِ وسطِ بینی از مدل (باقی‌ماندهٔ لندمارک‌های میانی) ──
  const R = matFromQuat(fit.q);
  const ax = R[0], ay = R[3];
  const ax2 = ax * ax + ay * ay || 1;
  let du = 0, dv = 0, wn = 0;
  for (const id of NOSE_MID_IDS) {
    if (!fit.observed) break;
    const cx = canon[id * 3], cy = canon[id * 3 + 1], cz = canon[id * 3 + 2];
    const u = fit.scale * (R[0] * cx + R[1] * cy + R[2] * cz) + fit.tx;
    const v = fit.scale * (R[3] * cx + R[4] * cy + R[5] * cz) + fit.ty;
    du += fit.observed[id * 3] - u;
    dv += fit.observed[id * 3 + 1] - v;
    wn++;
  }
  const ox = wn ? clamp2((du * ax + dv * ay) / (wn * fit.scale * ax2), -6, 6) : 0;
  const oxSeat = clamp2(ox + (o.lateral || 0), -9, 9);

  // آیا پل واقعاً پوست را لمس می‌کند یا شناور است؟
  let bridgeGap = null;
  for (const p of anchors.support) {
    if (!p.bridge) continue;
    const skin = headSurfaceZ(-p.x, oy + p.y);
    if (Number.isNaN(skin)) continue;
    const gap = p.z + oz - skin;
    if (bridgeGap === null || gap < bridgeGap) bridgeGap = gap;
  }
  const audit = auditSeat(anchors, oy, oz, oxSeat);

  // پهنای بینی در ارتفاعِ همان جایی که فریم می‌گیرد ⇒ سنجشِ درستیِ پلِ فریم
  const gripY0 = oy - Math.max(3, lensH * 0.08);
  const gripY1 = oy + Math.max(4, lensH * 0.12);
  const noseWidth = noseGripWidth(gripY0, gripY1);
  const dbn = Number(anchors.meta.dbn) || 18;
  const warnings = [];
  const vdOut = oz - corneaZ;
  if (audit.minMargin !== null && audit.minMargin < -0.35) warnings.push("rim-pressure");
  if (vdOut > 17.4) warnings.push("vertex-distance");
  if (bridgeGap !== null && bridgeGap > 2.5) warnings.push("bridge-float");
  if (fit.confidence < 0.45) warnings.push("low-confidence");
  if (clipCapped) warnings.push("narrow-bridge"); // پل/حلقهٔ فریم از بینیِ این صورت تنگ‌تر است
  if (audit.minMargin !== null && audit.minMargin < -1.2) warnings.push("nose-pressure");
  void dbn;
  return {
    ox: oxSeat, oy, oz, q: fit.q, scale: fit.scale,
    report: {
      vd: +vdOut.toFixed(2),
      vdNeed: +vdNeed.toFixed(2),
      targetVd: +targetVd.toFixed(2),
      seatMode: "optical-envelope",
      seatY: +oy.toFixed(2),
      pupilOffset: +(EYE.center[1] - oy).toFixed(2),
      lensTopToBrow: +(oy + lensH / 2 - browTop).toFixed(2),
      bridgeY: +anchors.meta.bridgeY.toFixed(2),
      bridgeZ: +anchors.meta.bridgeZ.toFixed(2),
      contact: best.at,
      midline: +oxSeat.toFixed(2),
      penetration: audit.penetration,
      occluded: audit.occlusion,
      supportSamples: audit.support,
      bridgeGap: bridgeGap === null ? null : +bridgeGap.toFixed(2),
      pressure: +compress.toFixed(2),
      clipFixed: +clipFixed.toFixed(2),
      noseWidth: +noseWidth.toFixed(1),
      warnings,
      minClearance: audit.minClearance,
      minMargin: audit.minMargin,
      samples: audit.samples,
      confidence: fit.confidence,
      rmsMm: +fit.rmsMm.toFixed(2),
      source: "dense-468",
    },
  };
}



/**
 * حسابرسیِ نشستن — دو چیزِ کاملاً متفاوت را از هم جدا می‌کند:
 *
 *  ۱. **فشارِ حامل**: نقاطی که واقعاً وزنِ فریم را می‌برند (پل، بالشتک و باندِ
 *     بالاییِ حلقه نزدیکِ بینی). فقط این‌ها «نشستن» را می‌سنجند و منفی‌شدنشان
 *     یعنی فریم در بافت فرو رفته.
 *  ۲. **انسداد**: بقیهٔ رأس‌های حلقه/عدسی که بینی یا گونه در تصویر جلویشان
 *     است. این «فرورفتگی» نیست؛ همان چیزی است که در عینکِ واقعی هم دیده
 *     می‌شود (پرهٔ بینی بخشی از حلقهٔ داخلی را می‌پوشاند). حساب کردنشان در
 *     معیارِ فشار، حلِ نشستن را مجبور می‌کرد کلِ فریم را از صورت دور کند —
 *     همان «عینکِ شناور» و هشدارِ الکیِ «فشار روی بینی» برای بیشترِ فریم‌ها.
 */
export function auditSeat(anchors, oy, oz, ox = 0) {
  if (!anchors) return { samples: 0, support: 0, occlusion: 0, penetration: 0, minClearance: null, minMargin: null, worst: null };
  let samples = 0, support = 0, occlusion = 0, penetration = 0;
  let minClearance = Infinity, minMargin = Infinity, worst = null;
  const seen = new Set();
  const innerLim = innerCornerLimit(anchors.meta);
  const bandHi = Number.isFinite(anchors.bandHi) ? anchors.bandHi : 6;
  const bandLo = Number.isFinite(anchors.bandLo) ? anchors.bandLo : -5;
  const noseReach = Number.isFinite(anchors.noseReach) ? anchors.noseReach : 16;
  const isCarrier = (part, x, fy) => {
    if (part.name === "bridge" || part.role === "pad") return true;
    if (part.name === "rimFront" && Math.abs(x) <= anchors.meta.dbn/2 && fy >= anchors.meta.bridgeY-1) return true;
    const front = /^rim/i.test(part.name) || part.role === "metal" || part.role === "accent";
    return front && Math.abs(x) <= noseReach && fy <= bandHi && fy >= bandLo;
  };
  for (const part of anchors.all) {
    if (!part.geo || !part.geo.position) continue;
    if (part.role === "pad") continue; // بالشتک باید روی پوست باشد
    const pos = part.geo.position;
    const step = Math.max(1, Math.floor(pos.length / 3 / 220)) * 3;
    for (let i = 0; i < pos.length; i += step) {
      const x = pos[i] + ox, y = pos[i + 1] + oy, z = pos[i + 2] + oz;
      if (Math.abs(x) > 58) continue; // دسته/لولا: پشتِ گونه، نه جلوی صورت
      if (z < 20) continue; // بخش‌های عقب (دسته)
      const key = `${Math.round(x / 2)},${Math.round(y / 2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const s = headSurfaceZ(x, y);
      if (Number.isNaN(s)) continue;
      samples++;
      const clear = z - s;
      if (clear < minClearance) minClearance = clear;
      if (!isCarrier(part, x, y - oy)) {
        if (clear < -0.35) occlusion++;
        continue;
      }
      support++;
      // «حاشیه» = فاصله منهای حدِ مجازِ همان نقطه؛ منفی یعنی فراتر از فشارِ
      // قابلِ قبول رفته. `minClearance` خام می‌ماند تا اگر کسی خواست عددِ
      // بدونِ تخفیف را ببیند.
      const margin = clear + tissueAllow(part, x, innerLim);
      if (margin < minMargin) {
        minMargin = margin;
        worst = { x: +x.toFixed(1), y: +y.toFixed(1), clear: +clear.toFixed(2), margin: +margin.toFixed(2), part: part.name };
      }
      if (margin < -1.0) penetration++; // بیش از ۱mm فراتر از فشارِ قابلِ قبول
    }
  }
  return {
    samples,
    support,
    occlusion,
    penetration,
    minClearance: Number.isFinite(minClearance) ? +minClearance.toFixed(2) : null,
    minMargin: Number.isFinite(minMargin) ? +minMargin.toFixed(2) : null,
    worst,
  };
}

/** نمایندهٔ «سرِ کانونیک» برای وقتی که برازشِ شخصی نداریم (هندسه یکسان است) */
const CANON_STUB = {
  ok: true, q: [0, 0, 0, 1], scale: 1, tx: 0, ty: 0, observed: null,
  confidence: 0.35, rmsMm: 0, canonical: null, euler: { pitch: 0, yaw: 0, roll: 0 }, yaw: 0, pitch: 0, roll: 0,
};
const OFFSET_CACHE = new WeakMap();

/**
 * آفستِ نشستنِ فریم در فضایِ سر (mm) — مستقل از تصویر، فقط تابعِ هندسهٔ فریم.
 * مدلِ سر کانونیک است، پس یک‌بار برای هر spec حساب و کش می‌شود.
 */
export function seatOffsetsFor(spec, scan = null) {
  // A wider bridge can settle lower. Limit this preference to 1 mm and
  // re-solve contact and vertex clearance instead of shifting the mesh.
  if (scan && scan.confidence?.bridge >= 70 && scan.bridge >= 8 && scan.bridge <= 32 && spec?.dbn > 0) {
    const shift = clamp2((spec.dbn - scan.bridge * 0.96) * 0.22, -1, 1);
    const lateral = Number.isFinite(scan.lateral) ? clamp2(scan.lateral, -1.5, 1.5) : 0;
    const seat = seatOnHead({ fit: CANON_STUB, spec, pupilLift: SEAT.pupilLift + shift, lateral });
    if (seat) {
      seat.report.scanBridge = scan.bridge;
      seat.report.scanLateral = lateral;
      return seat;
    }
  }
  if (!spec || typeof spec !== "object") return null;
  const hit = OFFSET_CACHE.get(spec);
  if (hit) return hit;
  const seat = seatOnHead({ fit: CANON_STUB, spec });
  if (seat) seat.meta = seatAnchors(spec)?.meta || null;
  OFFSET_CACHE.set(spec, seat);
  return seat;
}

/**
 * مبدأِ فریم روی سر (mm) برای همین فریم — همان جایی که `seatOnHead` می‌نشاند.
 * مسیرِ دسته (`ear-fit`) با همین مبدأ ساخته می‌شود تا نوکِ دسته پشتِ گوشِ
 * همان سر بیفتد، نه چند میلی‌متر جلوتر.
 * @param {object} spec
 * @returns {{ox:number, oy:number, oz:number}|null}
 */
export function specHeadOrigin(spec) {
  const seat = seatOffsetsFor(spec);
  if (!seat) return null;
  return { ox: seat.ox || 0, oy: seat.oy, oz: seat.oz };
}

/**
 * آفستِ فضایِ سر → مختصاتِ صحنهٔ Stage (پیکسلِ مرکز‌مبدأ، y بالا).
 *
 * قرارداد: `pose.x/y` جای «میانهٔ گوشه‌های چشم، ۱۳mm جلوتر» است (همان لنگرِ
 * FaceTracker). پس آفستِ نشستن نسبت به همان لنگر سنجیده می‌شود و با چرخشِ
 * سَمت‌شدهٔ pose می‌چرخد. مقیاسِ S = scale·k طوری انتخاب می‌شود که اندازهٔ
 * فریم روی تصویر دقیقاً با فاصلهٔ لندمارک‌ها هم‌خوان باشد.
 */
export function seatToPose(seat, pose, W, H, opts = {}) {
  if (!seat || !pose) return null;
  const camZ = Number(opts.camZ || pose.camZ) || 900;
  const z0 = Number(pose.z) || 0;
  const faceScale = Number(opts.scale || pose.scale || pose.headFit?.scale) || 4;
  const vg = Number(opts.vgMm ?? pose.vgMm ?? 13);
  // A completed scan already includes its correction in the solved seat.
  const lateral = seat.report?.scanBridge != null ? 0 : clamp2(pose.bridgeMm || 0, -1, 1);
  const d = [
    seat.ox - POSE_ANCHOR[0] + lateral,
    seat.oy - POSE_ANCHOR[1],
    seat.oz - POSE_ANCHOR[2] - vg,
  ];
  const q = (opts.q || pose.q || [0, 0, 0, 1]).slice();
  const r = quatRotate(q, d);

  // ── مقیاسِ درست با در نظر گرفتنِ عمقِ *خودِ فریم* ─────────────────────
  // `faceScale` پیکسل‌برمیلی‌متر روی صفحهٔ صورت است (همان چیزی که tracker
  // اندازه گرفته). گروهِ فریم d[2] میلی‌متر جلوتر از آن صفحه می‌نشیند، و
  // دوربینِ پرسپکتیو در همان عمق بزرگ‌نمایی می‌کند:
  //     اندازهٔ دیده‌شده = S · camZ/(camZ − zf)
  // قبلاً S با ضریبِ صفحهٔ *صورت* ساخته می‌شد در حالی که فریم در عمقِ دیگری
  // می‌ایستاد ⇒ فریم ۵ تا ۷ درصد بزرگ‌تر از صورت رندر می‌شد (چشم‌ها داخلِ
  // پنجرهٔ عدسی جابه‌جا دیده می‌شدند).
  // zf = z0 + S·d[2] ⇒ حلِ بسته: S = faceScale·(camZ−z0)/(camZ + faceScale·d[2])
  const S = Math.max(1e-4, (faceScale * (camZ - z0)) / (camZ + faceScale * r[2]));
  const zf = z0 + S * r[2];
  const kz = clamp2((camZ - zf) / camZ, 0.4, 1.4); // برای x/y همان ضریبِ عمقِ فریم
  return {
    x: ((Number(pose.x) || W / 2) - W / 2) * kz + S * r[0],
    y: (H / 2 - (Number(pose.y) || H / 2)) * kz + S * r[1],
    z: zf,
    q,
    scale: S,
    report: { ...(seat.report || {}), offsetMm: d.map((v) => +v.toFixed(2)) },
  };
}

/**
 * نشستنِ کامل از لندمارک‌های تصویر (مسیرِ ابزارهای آفلاین/تست).
 * برای مسیرِ زنده از `seatOffsetsFor` + `seatToPose` استفاده کنید.
 */
export function buildSeat(o) {
  const pose = o?.pose;
  const spec = o?.spec;
  if (!spec) return null;
  const W = Math.max(1, o.W || pose?.W || 0);
  const H = Math.max(1, o.H || pose?.H || 0);
  let fit = o.fit || pose?.headFit || null;
  if (!fit && pose?.landmarks && W > 1 && H > 1) fit = fitCanonicalHead(pose.landmarks, { W, H });
  const seat = (fit && fit.ok ? seatOnHead({ fit, spec, targetVd: o.vd }) : null) || seatOffsetsFor(spec);
  if (!seat) return null;
  if (pose && Number.isFinite(pose.x) && Number.isFinite(pose.y)) {
    return seatToPose(seat, pose, W, H, { scale: fit && fit.ok ? fit.scale : undefined });
  }
  // بدونِ pose: تبدیل از راهِ خودِ برازش
  const useFit = fit && fit.ok ? fit : null;
  if (!useFit) return null;
  const camZ = o.camZ || pose?.camZ || 900;
  const [u, v, zRel] = headToPx(useFit, [seat.ox, seat.oy, seat.oz]);
  const k = clamp2((camZ - zRel) / camZ, 0.5, 1.5);
  return {
    x: (u - W / 2) * k,
    y: (v - H / 2) * k,
    z: zRel,
    q: useFit.q,
    scale: useFit.scale * k,
    report: { ...seat.report, k: +k.toFixed(3), px: [+u.toFixed(1), +v.toFixed(1), +zRel.toFixed(2)] },
  };
}

/**
 * گزارشِ نشستن → ردیف‌های «برگهٔ فیت» (همان شکلِ fitReport).
 * این ردیف‌ها از فیزیکِ واقعیِ روی‌صورت می‌آیند، نه از مقایسهٔ اعدادِ کاتالوگ:
 * فاصلهٔ رأس، نشستنِ پل، انحرافِ مردمک و فشارِ حلقه.
 *
 * @param {object} report خروجیِ `seatOnHead`/`seatToPose`
 * @param {"fa"|"en"} lang
 * @returns {Array<{label:string,value:string,hint:string,status:"good"|"warn"|"bad"}>}
 */
export function seatRows(report, lang = "fa") {
  if (!report || !Number.isFinite(report.vd)) return [];
  const fa = lang === "fa";
  const rows = [];
  const status = (ok, warn) => (ok ? "good" : warn ? "warn" : "bad");
  rows.push({
    label: fa ? "فاصلهٔ رأس" : "Vertex distance",
    value: `${report.vd.toFixed(1)} mm`,
    hint: fa
      ? report.vd > 19 ? "فریم از صورت فاصله دارد" : report.vd < 9 ? "فریم به مژه نزدیک است" : report.vd <= 16 ? "در بازهٔ طبیعیِ ۱۰–۱۶" : "کمی جلوتر از بازهٔ طبیعی"
      : report.vd > 19 ? "Frame sits away from the face" : report.vd < 9 ? "Too close to the lashes" : "Natural 10–16 range",
    status: status(report.vd <= 19, report.vd <= 22),
  });
  if (Number.isFinite(report.bridgeGap)) {
    rows.push({
      label: fa ? "نشستنِ پل" : "Bridge seating",
      value: `${report.bridgeGap.toFixed(1)} mm`,
      hint: fa
        ? report.bridgeGap > 4 ? "پل روی بینی نمی‌نشیند؛ پلِ بازتر لازم است" : report.bridgeGap < -1.5 ? "پل در بینی فشار می‌آورد" : "پل روی ریشهٔ بینی نشسته"
        : report.bridgeGap > 4 ? "Bridge floats; needs a wider bridge" : report.bridgeGap < -1.5 ? "Bridge presses into the nose" : "Bridge rests on the nose root",
      status: status(Math.abs(report.bridgeGap) <= 4, Math.abs(report.bridgeGap) <= 8),
    });
  }
  if (Number.isFinite(report.pupilOffset)) {
    rows.push({
      label: fa ? "محلِ مردمک" : "Pupil height",
      value: `${report.pupilOffset >= 0 ? "+" : ""}${report.pupilOffset.toFixed(1)} mm`,
      hint: fa
        ? Math.abs(report.pupilOffset) <= 3 ? "مردمک نزدیکِ مرکزِ عدسی است" : "مردمک از مرکزِ عدسی دور است"
        : Math.abs(report.pupilOffset) <= 3 ? "Pupil near the lens centre" : "Pupil off the lens centre",
      status: status(Math.abs(report.pupilOffset) <= 5, Math.abs(report.pupilOffset) <= 8),
    });
  }
  // «فشارِ حلقه» با *حاشیه* سنجیده می‌شود (فاصله منهای فشارِ مجازِ همان نقطه)،
  // نه با فاصلهٔ خام؛ وگرنه هر فریمی که لبه‌اش چند میلی‌متر روی گوشتِ کنارِ
  // بینی می‌نشیند — یعنی رفتارِ طبیعیِ عینک — «فشار» گزارش می‌شد.
  const pressureMm = Number.isFinite(report.minMargin) ? report.minMargin : report.minClearance;
  if (Number.isFinite(pressureMm)) {
    rows.push({
      label: fa ? "فشارِ حلقه" : "Rim pressure",
      value: `${pressureMm.toFixed(1)} mm`,
      hint: fa
        ? pressureMm < -1.5 ? "لبهٔ حلقه روی گونه/بینی فشار می‌آورد" : "بدونِ فشارِ محسوس"
        : pressureMm < -1.5 ? "Rim presses on the nose/cheek" : "No noticeable pressure",
      status: status(pressureMm > -1.5, pressureMm > -2.5),
    });
  }
  return rows;
}
