/**
 * fit.js — تحلیل شکل صورت، امتیاز فیت، و پیشنهاد فریم
 *
 * این همان چیزی است که یک «افکت بامزه» را به ابزار فروش اپتیک تبدیل می‌کند:
 *  - شکل صورت از نسبت‌های استخوانی (نه فیلتر زیبایی)
 *  - دیسانتراسیون عدسی نسبت به مردمک (معیار واقعی اپتومتری)
 *  - پهنای فریم نسبت به پهنای صورت، و پهنای پل نسبت به پل بینی
 */

import { solveBridgeSeat } from "./seating.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** نسبت‌های پایه از لندمارک‌ها (p = نقطه در پیکسل) */
export function faceShapeMetrics(p) {
  const d = (a, b) => Math.hypot(p[a].x - p[b].x, p[a].y - p[b].y) || 1;
  const cheek = d(234, 454);
  const eL = d(33, 234),
    eR = d(263, 454);
  return {
    length: d(10, 152) / cheek,
    jaw: d(172, 397) / cheek,
    forehead: d(21, 251) / cheek,
    symmetry: Math.min(eL, eR) / Math.max(eL, eR || 1),
    cheekPx: cheek,
    faceWpx: cheek,
    noseW: d(188, 412), // کنار پل بینی؛ ۱۲۷/۳۵۶ شقیقه‌اند و پهنای صورت را برمی‌گردانند
  };
}

export function classifyShape(m) {
  if (m.symmetry < 0.72) return null; // سر خیلی کج است → نمونه نگیر
  if (m.length >= 1.5) return "oblong";
  if (m.forehead <= 0.82 && m.jaw <= 0.84) return "diamond";
  if (m.forehead - m.jaw >= 0.13) return "heart";
  if (m.jaw >= 0.93 && m.length <= 1.32) return "square";
  if (m.length <= 1.24) return "round";
  if (m.jaw - m.forehead >= 0.09) return "triangle";
  return "oval";
}

export const SHAPE_COPY = {
  oblong: {
    label: "کشیده (مستطیلی)",
    advice:
      "صورت کشیده‌تر از حالت متعادل است. فریم پهن و عمیق، طول صورت را کوتاه‌تر نشان می‌دهد؛ فریم باریک و بلند آن را بیشتر می‌کشد.",
    want: ["panto", "square", "rectangle", "aviator", "browline"],
  },
  round: {
    label: "گرد",
    advice: "پهنای صورت در گونه و فک جمع می‌شود. فریم گوشه‌دار و مستطیلی خط صورت را می‌شکند و صورت کشیده‌تر و خوش‌قاب دیده می‌شود.",
    want: ["square", "rectangle", "cateye", "browline", "hexagon"],
  },
  square: {
    label: "مربعی",
    advice: "خط فک پهن و مشخص است. فریم گرد و بیضی گوشه‌ها را نرم می‌کند؛ فریم مربعیِ تیز صورت را خشن‌تر می‌کند.",
    want: ["round", "roundmetal", "oval", "panto", "aviator"],
  },
  oval: {
    label: "بیضی",
    advice: "تناسبات صورت متعادل است؛ تقریباً هر فریمی می‌آید. برای شروع فریم‌های مشخصه‌دار مثل گربه‌ای و مربعی.",
    want: ["cateye", "square", "aviator", "browline", "wayfarer"],
  },
  heart: {
    label: "قلبی",
    advice: "پیشانی پهن‌تر از فک است. فریمی که پایینش گرد و سبک باشد و پهنای کمتری داشته باشد، تعادل را برمی‌گرداند.",
    want: ["round", "roundmetal", "oval", "aviator", "rimless"],
  },
  diamond: {
    label: "الماسی",
    advice: "گونه‌ها پهن‌ترین نقطه‌اند. فریم گربه‌ای با خط بالایی کشیده، توجه را از گونه به سمت چشم می‌برد.",
    want: ["oval", "square", "rectangle", "aviator", "roundmetal"],
  },
  triangle: {
    label: "مثلثی",
    advice: "فک پهن‌تر از پیشانی است. تأکید روی خط بالایی فریم و رنگ‌های روشن‌تر در بالا، تعادل می‌سازد.",
    want: ["cateye", "aviator", "browline", "square", "rectangle"],
  },
};

/** تجمیع نمونه‌های اسکن (برای حذف خطای تک‌فریم) */
export class ShapeScanner {
  constructor(need = 26) {
    this.need = need;
    this.items = [];
    this.t0 = 0;
    this.active = false;
  }
  start() {
    this.items = [];
    this.active = true;
    this.t0 = performance.now();
  }
  /** یک نمونه از لندمارک‌های پیکسلی */
  push(px) {
    if (!this.active) return null;
    const m = faceShapeMetrics(px);
    const sh = classifyShape(m);
    if (!sh) return { progress: this.items.length / this.need, shape: null, metrics: m };
    this.items.push({ ...m, shape: sh });
    const done = this.items.length >= this.need;
    if (!done) return { progress: this.items.length / this.need, shape: null, metrics: m };
    this.active = false;
    const tally = {};
    for (const it of this.items) tally[it.shape] = (tally[it.shape] || 0) + 1;
    const best = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
    const conf = Math.round((best[1] / this.items.length) * 100);
    return {
      progress: 1,
      done: true,
      shape: best[0],
      confidence: conf,
      metrics: {
        length: median(this.items.map((i) => i.length)),
        jaw: median(this.items.map((i) => i.jaw)),
        forehead: median(this.items.map((i) => i.forehead)),
        cheekPx: median(this.items.map((i) => i.cheekPx)),
      },
    };
  }
}

/**
 * اصلاح محافظه‌کارانهٔ محل نشستن پل.
 * ratio≈0.68 از داده‌های کاتالوگ/اسکن خود پروژه به‌عنوان نقطهٔ خنثی انتخاب شده؛
 * خروجی محدود است تا نویز اندازه‌گیری بینی هرگز placement اصلی را خراب نکند.
 */
export function bridgeSeatAdjustment(pose, spec) {
  const seat = solveBridgeSeat(pose, spec);
  // شکل legacy خروجی ناشناخته برای مصرف‌کنندگان عمومی حفظ می‌شود.
  if (seat.confidence === "unknown") return { yMm: 0, zMm: 0, ratio: null, confidence: "unknown" };
  return seat;
}

// Boxing width omits the material beyond the two lenses.
export function frameWidth(spec) {
  const xs = spec.frontOutline?.map(([x]) => x) || [];
  if (xs.length >= 12) return Math.max(...xs) - Math.min(...xs);
  return 2 * spec.lensW + spec.dbn;
}

/**
 * امتیاز فیت: مقایسهٔ اعداد میلی‌متری فریم با اندازه‌گیریِ صورتِ همان مشتری.
 * @returns {{key:string,label:string,value:string,status:'good'|'warn'|'bad',hint:string}[]}
 */
export function fitReport(product, pose, spec) {
  if (!pose || !spec) return [];
  // اگر سر خیلی چرخیده باشد (نیم‌رخ)، پهنای صورت از لندمارکِ گونهٔ پنهان
  // ساختگی می‌شود. در آن حالت عدد نشان نمی‌دهیم؛ یک ردیفِ صریح می‌گذاریم.
  const unreliable = pose.quality && pose.quality.faceWidthReliable === false;
  const faceW = pose.faceWmm ?? pose.faceW / pose.scale; // mm
  const lensCenterDist = spec.lensW + spec.dbn; // mm (فاصلهٔ مرکز تا مرکز عدسی‌ها)
  const total = frameWidth(spec);
  const decenter = (lensCenterDist - pose.pdMm) / 2;
  const noseW = pose.noseWmm || 0;
  const out = [];

  const widthRatio = total / Math.max(60, faceW);
  out.push(
    unreliable
      ? {
          key: "width",
          label: "پهنای فریم",
          value: `${Math.round(total)} mm`,
          status: "warn",
          hint: "سر چرخیده بود؛ برای سنجشِ پهنای صورت روبه‌رو نگاه کن (تصویر تازه بگیر).",
        }
      : {
          key: "width",
          label: "پهنای فریم",
          value: `${Math.round(total)} / ${Math.round(faceW)} mm`,
          status: widthRatio > 1.1 || widthRatio < 0.86 ? "warn" : "good",
          hint:
            widthRatio > 1.1
              ? "فریم از صورت پهن‌تر به نظر می‌رسد. سایز کوچک‌تر را هم امتحان کن."
              : widthRatio < 0.86
                ? "فریم کوچک‌تر از صورت است و گوشه‌های صورت را پهن‌تر نشان می‌دهد."
                : "پهنای فریم با عرض صورت هم‌خوان است.",
        },
  );

  out.push({
    key: "decentration",
    label: "مراکز عدسی",
    value: `${decenter > 0 ? "+" : ""}${decenter.toFixed(1)} mm`,
    status: Math.abs(decenter) > 5 ? "warn" : "good",
    hint:
      Math.abs(decenter) > 5
        ? "مرکز هندسی عدسی از مردمک فاصله دارد. برای عدسی طبی، مرکز اپتیکی را با عینک‌ساز بررسی کن."
        : "مرکز عدسی‌ها روی مردمک قرار می‌گیرد (اختلاف حدسی کمتر از ۵ میلی‌متر).",
  });

  out.push({
    key: "bridge",
    label: "پل فریم",
    value: `${Math.round(spec.dbn)} mm`,
    status: noseW && spec.dbn < noseW * 0.72 ? "warn" : "good",
    hint:
      noseW && spec.dbn < noseW * 0.72
        ? "پل این مدل باریک به نظر می‌رسد. تماس فریم با گونه را در پرو بررسی کن."
        : "برای بررسی راحتی پل و تماس با گونه، فریم را حضوری امتحان کن.",
  });

  const depth = (spec.lensH || spec.lensW * 0.85) / Math.max(28, pose.faceHmm || 185);
  out.push({
    key: "depth",
    label: "ارتفاع عدسی",
    value: `${Math.round(spec.lensH || spec.lensW * 0.85)} mm`,
    status: depth > 0.34 ? "warn" : "good",
    hint:
      depth > 0.34
        ? "عدسی بلند است و نیمی از صورت را می‌پوشاند؛ برای صورت‌های جمع‌تر فریم کوتاه‌تر بهتر است."
        : "ارتفاع عدسی نسبت به صورت مناسب است.",
  });
  return out;
}

/** خلاصهٔ چک‌ها به یک نمره و یک جمله (برای بج یا کارت فیت) */
export function fitScore(checks) {
  const rows = checks || [];
  if (!rows.length) return { score: null, level: "unknown", summary: "", warn: 0, hard: 0, checks: [] };
  const hard = rows.filter((c) => c.status === "bad").length;
  const warn = rows.filter((c) => c.status === "warn").length;
  const score = Math.max(0, Math.round(100 - hard * 34 - warn * 13));
  const level = hard ? "poor" : warn ? "ok" : "good";
  const first = rows.find((c) => c.status !== "good");
  return {
    score,
    level,
    warn,
    hard,
    summary: level === "good" ? "این فریم روی صورت تو اندازهٔ خوبی دارد." : (first && first.hint) || "",
    checks: rows,
  };
}

// Distances in mm. These are style/size heuristics, not an optical prescription.
// When hinge data is absent, use the same inset as the traced frame mesh.
// With only boxing dimensions we can give a weaker width signal.
export function scanMatch(product, report) {
  const shape = report?.shape;
  const tags = [...(product.tags || []), product.shape, product.style];
  const style = !!SHAPE_COPY[shape]?.want.some(w => tags.includes(w));
  const suggested = !!product.bestFor?.includes(shape);
  const match = { style, suggested, score: (style ? 3 : 0) + (suggested ? 1 : 0), mismatch: false };
  const {lensW, dbn, hingeWidth, frontOutline} = product.spec || {};
  if (product.sizeEstimated || !(lensW > 0 && dbn > 0)) return match;
  const {temple, bridge, pd, confidence} = report || {};
  if (confidence?.temple >= 70 && temple >= 90 && temple <= 185) {
    const span = hingeWidth > 0 ? hingeWidth : frontOutline?.length >= 12 ? frameWidth(product.spec) - 9 : null;
    const delta = Math.abs((span ?? (2 * lensW + dbn + 5)) - temple);
    match.width = delta;
    match.score += (span ? 5 : 3) * clamp(1 - delta / 10, -1.5, 1);
    match.mismatch = hingeWidth > 0 && delta > 14;
  }
  if (confidence?.bridge >= 70 && bridge >= 8 && bridge <= 32) {
    match.bridge = Math.abs(dbn - bridge * 0.96);
    match.score += 3 * clamp(1 - match.bridge / 4, -1.5, 1);
    match.mismatch ||= match.bridge > 7;
  }
  if (confidence?.pd >= 70 && pd >= 45 && pd <= 85) {
    match.decenter = Math.abs(lensW + dbn - pd) / 2;
    match.score += clamp(1 - match.decenter / 5, -1, 1);
  }
  if (match.mismatch) match.score -= 15;
  return match;
}

export function recommend(catalog, shape, opts = {}) {
  const g = opts.gender === "male" || opts.gender === "female" ? opts.gender : null; // جنسیت نامعلوم = بدون فیلتر
  const fits = (p) => !g || !p.gender || p.gender === "unisex" || p.gender === g;
  let pool = catalog;
  if (g) {
    const ok = catalog.filter(fits);
    pool = ok.length >= 3 ? ok : catalog; // اگر لیست خیلی کوتاه می‌شد، همه را نگه می‌داریم
  }
  const scored = pool.map((p) => {
    const match = scanMatch(p, { ...opts.report, shape });
    let s = opts.report ? match.score : (match.style ? 2.2 : 0) + (match.suggested ? 3.4 : 0);
    if (opts.exclude && opts.exclude.includes(p.id)) s -= 10;
    if (g && !fits(p)) s -= 6;
    if ((opts.id && opts.id === p.id) || (opts.sku && opts.sku === p.sku)) s += 4;
    return { p, s };
  });
  return scored.sort((a, b) => b.s - a.s).map((x) => x.p);
}

// Keep the highest ranked colour/size of each model.
export function scanPicks(products,report) {
  if (!SHAPE_COPY[report?.shape]) return [];
  const families = new Set();
  const ranked = recommend(products,report.shape,{report}).filter(p => {
    const key = JSON.stringify([p.brand,p.modelFamily || p.id]);
    if (families.has(key)) return false;
    families.add(key);
    return true;
  });
  // Keep the closest variant, without promoting a worse fit for variety.
  const compatible = ranked.filter(p => !scanMatch(p, report).mismatch);
  return (compatible.length ? compatible : ranked).slice(0, 4);
}

/**
 * انیمیشن «اسکن نقاط صورت»: شبکه‌ای از نقاط که روی صورت می‌نشینند
 * و خطوط اصلی صورت را می‌کشند (بازخورد بصریِ «دارم اندازه می‌گیرم»).
 */
import { FACE_TRIS } from "./face-topology.js";

// Draw each shared edge only once.
const scanEdges = [...new Set(Array.from(FACE_TRIS, (a, i) => {
  const b = FACE_TRIS[i % 3 === 2 ? i - 2 : i + 1];
  return Math.min(a,b) * 468 + Math.max(a,b);
}))].map(k => [Math.floor(k / 468), k % 468]);

export class FaceMeshScan {
  constructor(canvas) {
    this.cv = canvas;
    this.ctx = canvas.getContext("2d");
    this.active = false;
    this.t0 = 0;
    this.seen = null;
    this.fade = 0;
  }
  start() {
    this.fade = 0;
    this.reduced = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    this.active = true;

    this.t0 = performance.now();
  }
  stop(fadeMs = 500) {
    if (!this.active) return;
    this.active = false;
    this.fade = 1;
    this.fadeT = performance.now();
    this.fadeMs = fadeMs;
  }
  /** شبکه‌های خطی (زنجیره‌های ایندکس MediaPipe) */
  static LINES = [
    [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109, 10],
    [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246, 33],
    [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466, 263],
    [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
    [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
    [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185, 61],
    [168, 6, 197, 195, 5, 4, 1],
  ];

  draw(pose, progress = 0, valid = true) {
    const ctx = this.ctx;
    if (!ctx || (!this.active && !this.fade && this.cleared)) return;
    const { width: w, height: h } = ctx.canvas;
    const now = performance.now();
    ctx.clearRect(0, 0, w, h);
    this.cleared = true;
    if (this.fade) this.fade = Math.max(0, 1 - (now - this.fadeT) / this.fadeMs);
    if ((!this.active && !this.fade) || !pose?.landmarks || pose.landmarks.length < 468) return;
    this.cleared = false;
    const pts = pose.landmarks.map(p => [p.x * w, p.y * h]);
    const oval = FaceMeshScan.LINES[0];
    const top = Math.min(...oval.map(i => pts[i][1]));
    const height = Math.max(...oval.map(i => pts[i][1])) - top;
    if (!(height > 1)) return;
    const unit = clamp(height / 350, 0.6, 3.5);
    const phase = this.reduced ? progress : (1 - Math.cos((now - this.t0) / 420)) / 2;
    const y = top + phase * height;
    ctx.save();
    ctx.globalAlpha = this.active ? 1 : this.fade;
    ctx.lineJoin = "round";
    const path = ids => {
      ctx.beginPath();
      for (const i of ids) ctx.lineTo(...pts[i]);
    };
    path(oval);
    ctx.clip();
    const color = valid ? "94,255,219" : "255,203,125";
    const band = ctx.createLinearGradient(0,y-height*.16,0,y+height*.16);
    for (const [pos,alpha] of [[0,0],[.46,.13],[.5,.36],[.54,.13],[1,0]]) band.addColorStop(pos, `rgba(${color},${alpha})`);
    ctx.fillStyle = band;
    ctx.fillRect(0, top, w, height);
    ctx.lineWidth = .65 * unit;
    ctx.strokeStyle = `rgba(${color},${.12 + .14 * progress})`;
    ctx.beginPath();
    for (const [a,b] of scanEdges) {
      ctx.moveTo(...pts[a]); ctx.lineTo(...pts[b]);
    }
    ctx.stroke();
    ctx.lineWidth = 1.15 * unit;
    ctx.strokeStyle = `rgba(${color},.82)`;
    for (const line of FaceMeshScan.LINES) { path(line); ctx.stroke(); }
    ctx.fillStyle = "#efffff";
    ctx.beginPath();
    for (let i=0; i<468; i++) {
      const [x,py] = pts[i];
      if (Math.abs(py-y) > height*.06 && i % 11) continue;
      ctx.moveTo(x + 1.45*unit,py); ctx.arc(x,py,1.45*unit,0,Math.PI*2);
    }
    ctx.fill();
    if (valid && pts[477]) {
      for (const i of [468,473]) {
        const [x,py] = pts[i];
        const radius = Math.hypot(pts[i+1][0]-x,pts[i+1][1]-py);
        ctx.beginPath(); ctx.arc(x,py,radius,0,Math.PI*2); ctx.stroke();
      }
    }
    ctx.restore();
  }
}
