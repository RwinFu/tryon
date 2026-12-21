/**
 * tracking.js — ردیابی صورت با MediaPipe Face Landmarker + حل‌کردن فیت میلی‌متری
 * بازطراحی ۲۰۲۶: اکنون از ماژول دوربین جدید (camera.js) استفاده می‌کند
 *
 * منطق اندازه‌گیری (چیزی که این کار را از «افکت اینستاگرام» جدا می‌کند):
 *  فاصلهٔ مردمک‌ها در پیکسل ↔ میلی‌متر واقعی ⇒ فاصلهٔ دوربین از صورت؛
 *  فریم عینک vg میلی‌متر جلوتر از صفحهٔ چشم است ⇒ تصحیح مقیاس پرسپکتیو.
 */

import { Camera, cameraErrorInfo } from "./camera.js";
import { fitCanonicalHead, headToPx, bridgeOffset } from "./head-fit.js";
import { solveWearableScale } from "./seating.js";
import { CANONICAL_MM } from "./face-topology.js";

const MIRRORS = {
  vision: [
    { module: "lib/tasks-vision/vision_bundle.mjs", wasm: "lib/tasks-vision/wasm" },
    {
      module: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
      wasm: "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm",
    },
    {
      module: "https://unpkg.com/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs",
      wasm: "https://unpkg.com/@mediapipe/tasks-vision@0.10.14/wasm",
    },
  ],
  faceModel: [
    "lib/face_landmarker.task",
    "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task",
  ],
  hairModel: [
    "lib/hair_segmenter.tflite",
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/hair_segmenter/float32/latest/hair_segmenter.tflite",
    "lib/selfie_multiclass_256x256.tflite",
    "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite",
  ],
};

/** نقاط ثابت (بدون تأثیر پلک زدن) برای مقیاس و چرخش */
const P = {
  eyeOuterL: 33,
  eyeOuterR: 263,
  irisL: 468,
  irisR: 473,
  browL: 70,
  browR: 300,
  noseBridge: 6,
  noseTip: 4,
  noseSideL: 188,
  noseSideR: 412,
  chin: 152,
  faceL: 234,
  faceR: 454,
  foreheadL: 103,
  foreheadR: 336,
  jawL: 172,
  jawR: 397,
  cheekL: 234,
  cheekR: 454,
  mouthL: 61,
  mouthR: 291,
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const IRIS_MM = 11.7;
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s.length % 2 ? s[(s.length - 1) >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export function estimatePdMm(pupilPx, irisDiamPx) {
  if (!(pupilPx > 4) || !(irisDiamPx > 1)) return null;
  return clamp((pupilPx * IRIS_MM) / irisDiamPx, 50, 78);
}

function irisDiameterPx(lms, toPx) {
  const pairs = [[469, 471],[470, 472],[474, 476],[475, 477]];
  const ds = [];
  for (const [a, b] of pairs) {
    const d = pairPx(lms, a, b, toPx);
    if (d > 2) ds.push(d);
  }
  return ds.length ? median(ds) : 0;
}

function pairPx(lms, a, b, toPx) {
  if (!lms?.[a] || !lms?.[b]) return 0;
  const pa = toPx(lms[a]);
  const pb = toPx(lms[b]);
  return Math.hypot(pb.x - pa.x, pb.y - pa.y);
}

/** فیلتر یک‌یورو */
class OneEuro {
  constructor(minCutoff = 1.1, beta = 0.008, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = 0;
  }
  alpha(cutoff, dt) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / Math.max(dt, 1e-4));
  }
  filter(x, t) {
    if (this.xPrev === null) {
      this.xPrev = x;
      this.tPrev = t;
      return x;
    }
    const dt = Math.max(1e-4, (t - this.tPrev) / 1000);
    this.tPrev = t;
    const dx = (x - this.xPrev) / dt;
    const aD = this.alpha(this.dCutoff, dt);
    const dxHat = this.dxPrev + aD * (dx - this.dxPrev);
    this.dxPrev = dxHat;
    const cutoff = this.minCutoff + this.beta * Math.abs(dxHat);
    const a = this.alpha(cutoff, dt);
    const out = this.xPrev + a * (x - this.xPrev);
    this.xPrev = out;
    return out;
  }
}

async function withTimeout(p, ms, label) {
  let t;
  try {
    return await Promise.race([
      p,
      new Promise((_, rej) => { t = setTimeout(() => rej(new Error("timeout: " + label)), ms); }),
    ]);
  } finally { clearTimeout(t); }
}

export class FaceTracker {
  /**
   * @param {{baseURL:string, assets?:object, log?:(m:string)=>void, pd?:number, autoPd?:boolean, vertexDistance?:number, focalScale?:number, delegate?:string, camera?:Camera}} opts
   */
  constructor(opts = {}) {
    this.o = opts;
    this.base = opts.baseURL || "";
    this.assets = opts.assets || {};
    this.log = opts.log || (() => {});
    this.pdMm = opts.pd || 63;
    this.autoPd = opts.autoPd !== false;
    this.vg = opts.vertexDistance ?? 13;
    this.focalScale = opts.focalScale || 0.75;
    this.state = "idle";

    // دوربین جدید - اگر بیرون داده شده استفاده کن، وگرنه بساز
    this.camera = opts.camera || new Camera({ log: this.log, preferredFacing: "user" });
    this.video = this.camera.video; // برای سازگاری با کد قدیمی

    this.W = 0;
    this.H = 0;
    this.f = {
      x: new OneEuro(), y: new OneEuro(), z: new OneEuro(),
      s: new OneEuro(1.5, 0.12), c: new OneEuro(0.18, 0.0006),
      // شواهد شکل صورت کندتر از pose تغییر می‌کنند؛ فیلتر مستقل جلوی
      // بالا/پایین پریدن پل و روشن/خاموش‌شدن mask نیم‌رخ را می‌گیرد.
      noseW: new OneEuro(0.7, 0.015), visualYaw: new OneEuro(1.1, 0.025),
    };
    this.q = null;
    this.samples = [];
    this.pdSamples = [];
    this.pdLocked = false;
    this.lastTs = 0;
    this.lastVideoTime = -1;
    this.faces = 0;
    this.missStreak = 0;
    this.photoMode = false;
    this.imageResult = null;
    this.stream = null;

    // اتصال رویدادهای دوربین
    this.camera.on("resize", ({ w, h }) => { this.W = w; this.H = h; });
    this.camera.on("state", (s) => {
      if (s.state === "active") {
        this.W = this.camera.W;
        this.H = this.camera.H;
        this.stream = this.camera.stream;
        this.video = this.camera.video;
      }
    });
  }

  get ready() { return !!this.landmarker && this.state === "live"; }

  async init(onProgress = () => {}) {
    const list = (key, fallback) => (this.assets[key] ? [].concat(this.assets[key], fallback) : fallback);
    const abs = (u) => (u.startsWith("http") || !this.base ? u : this.base + "/" + u);

    onProgress("3d", "در حال آماده‌سازی نمایش سه‌بعدی…");
    if (!this.vision) {
      let mod = null, fs = null, err = null;
      for (const src of list("vision", MIRRORS.vision)) {
        try {
          mod = await withTimeout(import(abs(src.module)), 20000, "vision module");
          fs = await withTimeout(mod.FilesetResolver.forVisionTasks(abs(src.wasm)), 20000, "wasm");
          break;
        } catch (e) { err = e; }
      }
      if (!mod) throw err || new Error("MediaPipe unavailable");
      this.vision = mod;
      this.fileset = fs;
    }
    onProgress("model", "در حال آماده‌سازی تشخیص صورت…");
    this.landmarker = await this.createLandmarker(onProgress);
    this.state = "ready";
    // دوربین را هم init کن
    try { await this.camera.init(); } catch {}
    return this;
  }

  async createLandmarker(onProgress) {
    const list = (key, fallback) => (this.assets[key] ? [].concat(this.assets[key], fallback) : fallback);
    const abs = (u) => (u.startsWith("http") || !this.base ? u : this.base + "/" + u);
    let err;
    for (const url of list("faceModel", MIRRORS.faceModel)) {
      for (const delegate of this.o.delegate ? [this.o.delegate] : ["GPU", "CPU"]) {
        try {
          onProgress("model", "مدل هوش مصنوعی (" + delegate + ")…");
          return await withTimeout(
            this.vision.FaceLandmarker.createFromOptions(this.fileset, {
              baseOptions: { modelAssetPath: abs(url), delegate },
              runningMode: "VIDEO",
              numFaces: 1,
              outputFaceBlendshapes: false,
              outputFacialTransformationMatrixes: true,
              minFaceDetectionConfidence: 0.5,
              minFacePresenceConfidence: 0.5,
              minTrackingConfidence: 0.5,
            }),
            45000,
            "landmarker " + delegate,
          );
        } catch (e) { err = e; }
      }
    }
    throw err || new Error("face model unavailable");
  }

  async initHair() {
    if (this.segmenter || this.hairFailed) return;
    const abs = (u) => (u.startsWith("http") || !this.base ? u : this.base + "/" + u);
    const list = (key, fallback) => (this.assets[key] ? [].concat(this.assets[key], fallback) : fallback);
    let err;
    for (const url of list("hairModel", MIRRORS.hairModel)) {
      try {
        this.segmenter = await withTimeout(
          this.vision.ImageSegmenter.createFromOptions(this.fileset, {
            baseOptions: { modelAssetPath: abs(url), delegate: "CPU" },
            runningMode: "VIDEO",
            outputCategoryMask: true,
            outputConfidenceMasks: false,
          }),
          45000,
          "hair model",
        );
        return this.segmenter;
      } catch (e) { err = e; }
    }
    this.hairFailed = true;
    this.log("hair-unavailable", err?.message || "");
    return null;
  }

  /** شروع دوربین با ماژول جدید */
  async startCamera({ facing = "user", light = false, portrait = false, deviceId = null, torch = false, zoom = null } = {}) {
    if (this.photoMode) {
      // از حالت عکس به دوربین برمی‌گردیم
      this.photoMode = false;
      this.imageResult = null;
    }
    try {
      await this.camera.init();
      const stream = await this.camera.start({
        facing,
        deviceId,
        // ورودی 720p برای لبهٔ فریم و کالیبراسیون عنبیه؛ حالت lite هزینه را
        // با نرخ رندر و افکت کمتر پایین می‌آورد، نه با تصویر تار 480p.
        width: light ? 960 : 1280,
        height: 720,
        portrait,
        torch,
        zoom,
      });
      this.video = this.camera.video;
      this.stream = stream;
      this.W = this.camera.W;
      this.H = this.camera.H;
      this.photoMode = false;
      this.imageResult = null;
      this.resetTracking();
      this.state = "live";
      return stream;
    } catch (e) {
      const info = cameraErrorInfo(e);
      const mapped = new Error(e.message || "camera unavailable");
      mapped.name = e.name || "NotFoundError";
      mapped._key = info.key;
      throw mapped;
    }
  }

  /** برای سازگاری: enumerate devices */
  async listCameras() {
    return this.camera.enumerateDevices();
  }
  async switchCamera() {
    const s = await this.camera.switchFacing();
    this.video = this.camera.video;
    this.stream = s;
    this.W = this.camera.W;
    this.H = this.camera.H;
    this.resetTracking();
    return s;
  }
  async setTorch(on) { return this.camera.setTorch(on); }
  async setZoom(z) { return this.camera.setZoom(z); }

  stopCamera() {
    this.camera.stop();
    this.stream = null;
    this.lastVideoTime = -1;
    if (this.state === "live") this.state = "ready";
  }

  dispose() {
    this.stopCamera();
    this.camera.dispose();
    this.landmarker?.close?.();
    this.segmenter?.close?.();
    this.landmarker = null;
    this.segmenter = null;
  }

  resetTracking() {
    this.faceWLock = null;
    this.bridgeSamples = [];
    this.faceWidthReliable = false;
    this._fitSeed = null;
    this.manualScaleRatio = null;
    this.pose = null;
    this.q = null;
    this.lastTs = 0;
    this.lastVideoTime = -1;
    this.missStreak = 0;
    this.pdSamples = [];
    if (this.autoPd) {
      this.pdMm = this.o.pd || 63;
      this.pdLocked = false;
    }
    this.f = {
      x: new OneEuro(), y: new OneEuro(), z: new OneEuro(),
      s: new OneEuro(1.5, 0.12), c: new OneEuro(0.18, 0.0006),
      // شواهد شکل صورت کندتر از pose تغییر می‌کنند؛ فیلتر مستقل جلوی
      // بالا/پایین پریدن پل و روشن/خاموش‌شدن mask نیم‌رخ را می‌گیرد.
      noseW: new OneEuro(0.7, 0.015), visualYaw: new OneEuro(1.1, 0.025),
    };
  }

  get size() { return { w: this.W, h: this.H }; }

  resize(w, h) {
    if (this.W === w && this.H === h) return false;
    this.W = w; this.H = h;
    return true;
  }

  process(ts, force = false) {
    const v = this.video;
    if (this.photoMode) return this.pose || null;
    if (!this.landmarker || !v.videoWidth) return null;
    // سایز را از دوربین بگیر اگر تغییر کرده
    if (this.camera.W && this.camera.H) {
      this.W = this.camera.W;
      this.H = this.camera.H;
    } else {
      this.resize(v.videoWidth, v.videoHeight);
    }
    if (!force && v.currentTime === this.lastVideoTime) return this.pose || null;
    this.lastVideoTime = v.currentTime;
    let res = null;
    try {
      res = this.landmarker.detectForVideo(v, ts);
    } catch (e) {
      this.log("detect-error", e.message);
    }
    if (!res?.faceLandmarks?.length) {
      // Hold across a blink, but never leave a frame hanging at low FPS.
      if (++this.missStreak > 6 || ts - this.lastTs > 220) this.pose = null;
      return this.pose || null;
    }
    if (this.missStreak && !this.pose) {
      this.resetTracking();
      this.lastVideoTime = v.currentTime;
    }
    this.missStreak = 0;
    this.pose = this.solve(res, ts);
    return this.pose;
  }

  px(p) { return { x: p.x * this.W, y: p.y * this.H }; }

  solve(res, ts) {
    const lms = res.faceLandmarks[0];
    const W = this.W, H = this.H;
    const eyeL = this.px(lms[P.irisL] ? lms[P.irisL] : mid(lms[P.eyeOuterL], lms[159], lms[145]));
    const eyeR = this.px(lms[P.irisR] ? lms[P.irisR] : mid(lms[P.eyeOuterR], lms[386], lms[374]));
    const iris = Math.max(4, Math.hypot(eyeR.x - eyeL.x, eyeR.y - eyeL.y));
    const midEye = { x: (eyeL.x + eyeR.x) / 2, y: (eyeL.y + eyeR.y) / 2 };
    const nose = this.px(lms[P.noseBridge]);
    const tip = this.px(lms[P.noseTip]);
    const chin = this.px(lms[P.chin]);
    const faceL = this.px(lms[P.faceL]), faceR = this.px(lms[P.faceR]);
    const faceW = Math.max(1, Math.hypot(faceR.x - faceL.x, faceR.y - faceL.y));

    // ── برازشِ چگالِ سرِ کانونیک روی همهٔ ۴۶۸ نقطه ──────────────────────
    // چرخش و مقیاسِ متریک از دلِ همین برازش می‌آید (نه از ماتریسِ MediaPipe که
    // در نیم‌رخ اشتباه است، و نه از حدسِ PD). برای هزینهٔ کم، زوایای فریمِ قبل
    // به‌عنوان seed داده می‌شود (۴ms در برابر ۲۲ms).
    let headFit = null;
    try {
      headFit = fitCanonicalHead(lms, { W, H, seed: this._fitSeed || undefined });
    } catch { headFit = null; }
    // اعتماد به برازش: همهٔ آستانه‌ها باید *بدونِ واحدِ پیکسل* باشند.
    //   • rmsPx به رزولوشنِ عکس وابسته است (آپلودِ ۱۲۵۰px خطای ۱۰px می‌دهد،
    //     همان صورت در ۵۱۲px خطای ۴px) ⇒ فقط rmsMm معیار است.
    //   • سقفِ ثابتِ ۳px/mm هر عکسِ نزدیک را رد می‌کرد و به مقیاسِ PD سقوط
    //     می‌کرد؛ در نیم‌رخ همین سقوط، فریم را ۴۷٪ کوچک‌تر می‌کرد.
    //     اعتبارِ مقیاس را خودِ head-fit با اندازهٔ دیده‌شدهٔ صورت می‌سنجد.
    const trustFit = !!(
      headFit && headFit.ok &&
      headFit.rmsMm < 14 &&
      Number.isFinite(headFit.scale) && headFit.scale > 0.05 && headFit.scale < 40 &&
      headFit.inlierRatio > 0.42 && headFit.confidence > 0.2
    );
    if (trustFit) {
      this._fitSeed = { yaw: headFit.yaw * 57.2957795, pitch: headFit.pitch * 57.2957795, roll: headFit.roll * 57.2957795 };
    }
    const q = trustFit
      ? headFit.q.slice()
      : quatFrom(res, lms, { midEye, nose, tip, faceW, H, W }, (v) => this.px(v));
    const front = applyQ(q, [0, 0, 1]);
    const eyeAxis = applyQ(q, [1, 0, 0]);
    const projectedEyeAxis = Math.max(0.45, Math.hypot(eyeAxis[0], eyeAxis[1]));
    const frontal = front[2] > 0.94;
    const irisDia = irisDiameterPx(lms, (p) => this.px(p));
    const eyesOpen = pairPx(lms, 159, 145, (p) => this.px(p)) > iris * 0.035 &&
      pairPx(lms, 386, 374, (p) => this.px(p)) > iris * 0.035;

    if (this.autoPd && frontal && eyesOpen) {
      const est = estimatePdMm(iris, irisDia);
      if (est && est > 50 && est < 78) {
        this.pdSamples.push(est);
        if (this.pdSamples.length > 40) this.pdSamples.shift();
        const m = median(this.pdSamples);
        if ((this.photoMode || this.pdSamples.length >= 24) && !this.pdLocked) {
          this.pdLocked = true;
          this.pdMm = +m.toFixed(1);
          this.log("pd-locked", String(this.pdMm));
        } else if (this.pdLocked) {
          this.pdMm = +(this.pdMm * 0.96 + m * 0.04).toFixed(2);
        } else if (this.pdSamples.length >= 6) {
          this.pdMm = +(this.pdMm * 0.8 + m * 0.2).toFixed(2);
        }
      }
    }
    const pdMm = this.pdMm;

    const focalPx = this.focalScale * Math.max(W, H);
    const scaleSolution = solveWearableScale({
      eyeSpanPx: iris, pdMm, faceWidthPx: faceW, projectedAxis: projectedEyeAxis,
    });
    // مقیاسِ متریک: برازشِ چگال مستقیم px/mm را می‌دهد (خطای اندازه‌گیری‌شدهٔ
    // روشِ PD روی عکسِ آزمون ۶ تا ۹ درصد بود). PD فقط بازگشتِ امن است.
    // Use a manual PD only when the irises are visible and nearly frontal.
    // Keep the calibrated ratio through turns, where foreshortening is unreliable.
    if (this.autoPd) this.manualScaleRatio = null;
    else if (trustFit && frontal && eyesOpen && lms[473]) {
      const ratio = clamp(scaleSolution.optical / headFit.scale, 0.85, 1.15);
      this.manualScaleRatio = this.manualScaleRatio == null ? ratio : 0.9 * this.manualScaleRatio + 0.1 * ratio;
    }
    const scale = trustFit ? headFit.scale * (this.manualScaleRatio ?? 1) : scaleSolution.scale;
    // پهنای صورت به میلی‌متر: نسبتِ پهنای *دیده‌شده* به پهنای همان دو لندمارک
    // در مدلِ برازش‌شده (با همان چرخش) × پهنای کانونیک. تقسیمِ ساده بر
    // `scale·projectedEyeAxis` در نیم‌رخ دوبار تصحیح می‌کرد و ۱۵٪ باد می‌داد.
    const canonFaceW = Math.abs(CANONICAL_MM[P.faceL * 3] - CANONICAL_MM[P.faceR * 3]);
    let modelFaceW = 0;
    if (trustFit) {
      const a = headToPx(headFit, [CANONICAL_MM[P.faceL * 3], CANONICAL_MM[P.faceL * 3 + 1], CANONICAL_MM[P.faceL * 3 + 2]]);
      const b = headToPx(headFit, [CANONICAL_MM[P.faceR * 3], CANONICAL_MM[P.faceR * 3 + 1], CANONICAL_MM[P.faceR * 3 + 2]]);
      modelFaceW = Math.hypot(a[0] - b[0], a[1] - b[1]);
    }
    // پهنای صورت فقط در حالتِ تقریباً روبه‌رو اندازه‌گیری می‌شود. در نیم‌رخ،
    // لندمارکِ گونهٔ دور پنهان است و MediaPipe آن را «کشیده» تخمین می‌زند؛ عددِ
    // حاصل (۱۵۴mm به‌جای ۱۳۷mm) هم فیت را خراب می‌کند هم اندازهٔ فریم را.
    // پس: اندازه‌گیریِ تازه فقط وقتی |yaw|<۳۰°، وگرنه آخرین عددِ سالم می‌ماند.
    const rawFaceWmm = trustFit && modelFaceW > 1
      ? (canonFaceW * faceW) / (modelFaceW * (this.manualScaleRatio ?? 1))
      : faceW / (scale * projectedEyeAxis);
    // yaw و visualYaw پایین‌تر (پس از فیلترِ زمانی) ساخته می‌شوند؛ این‌جا همان
    // زاویهٔ خامِ خودِ برازش کافی است و ترتیبِ کد را نمی‌شکند.
    const fitYaw = trustFit ? Math.abs(headFit.yaw) : Math.PI;
    const frontalEnough = fitYaw < 0.52; // ~۳۰°
    if (frontalEnough && rawFaceWmm > 105 && rawFaceWmm < 175) {
      this.faceWLock = this.faceWLock == null ? rawFaceWmm : this.faceWLock * 0.82 + rawFaceWmm * 0.18;
    }
    // بدونِ قفل (مثلاً یک عکسِ نیم‌رخ)، عدد را به بازهٔ آنتروپومتریکِ پهنای
    // صورتِ بزرگسال (۱۲۰ تا ۱۶۰mm) نگه می‌داریم تا فیت‌شیت ۱۶۸mm نشان ندهد.
    const faceWmmClamped = clamp(rawFaceWmm, 120, 160);
    const faceWmmEst = this.faceWLock != null ? this.faceWLock : faceWmmClamped;
    this.faceWidthReliable = frontalEnough || this.faceWLock != null;
    const vgPx = this.vg * scale;
    const socketL = mid(lms[33], lms[133]);
    const socketR = mid(lms[362], lms[263]);
    const anchor = this.px(mid(socketL, socketR));
    const bridgeY = Math.hypot(nose.x - midEye.x, nose.y - midEye.y);
    const z0 = vgPx * front[2];
    const perspective = focalPx / (focalPx - z0);
    const raw = {
      x: W / 2 + (anchor.x - W / 2 + front[0] * vgPx) * perspective,
      y: H / 2 + (anchor.y - H / 2 - front[1] * vgPx) * perspective,
      z: z0,
      scale,
      camZ: focalPx,
      q,
      front,
    };

    const t = ts || performance.now();
    const jump = this.pose ? Math.hypot(raw.x - this.pose.x, raw.y - this.pose.y) / Math.max(1, scale) : 0;
    const relock = jump > 46 || (this.pose && t - this.lastTs > 300);
    if (relock) {
      for (const filter of Object.values(this.f)) {
        filter.xPrev = null;
        filter.dxPrev = 0;
      }
    }
    // Bound lag in millimetres. Still faces keep the low-pass response.
    const follow = (filter, value, limit) => {
      const filtered = filter.filter(value, t);
      filter.xPrev = clamp(filtered, value - limit, value + limit);
      return filter.xPrev;
    };
    // Stabilize the eye sockets independently of gaze. Apply vertex distance
    // once using the same filtered rotation and scale as the rendered frame.
    const ax = follow(this.f.x, anchor.x, 0.9 * scale);
    const ay = follow(this.f.y, anchor.y, 0.9 * scale);
    const s = follow(this.f.s, raw.scale, 0.035 * scale);
    const camZ = this.f.c.filter(raw.camZ, t);
    if (this.pose?.q) {
      const dot = q[0] * this.pose.q[0] + q[1] * this.pose.q[1] + q[2] * this.pose.q[2] + q[3] * this.pose.q[3];
      const sign = dot < 0 ? -1 : 1;
      const angle = 2 * Math.acos(clamp(Math.abs(dot), 0, 1));
      const tau = 55 / (1 + 9 * angle);
      const a = relock ? 1 : clamp(1 - Math.exp(-(t - this.lastTs) / tau), Math.max(0.08, 1 - 0.035 / Math.max(angle, 1e-6)), 1);
      this.q = [
        this.pose.q[0] + (q[0] * sign - this.pose.q[0]) * a,
        this.pose.q[1] + (q[1] * sign - this.pose.q[1]) * a,
        this.pose.q[2] + (q[2] * sign - this.pose.q[2]) * a,
        this.pose.q[3] + (q[3] * sign - this.pose.q[3]) * a,
      ];
      const n = Math.hypot(...this.q) || 1;
      this.q = this.q.map((v) => v / n);
    } else this.q = q.slice();
    this.lastTs = t;

    const smoothFront = applyQ(this.q, [0, 0, 1]);
    const distance = this.vg * s;
    const z = distance * smoothFront[2];
    const magnification = camZ / (camZ - z);
    const x = W / 2 + (ax - W / 2 + smoothFront[0] * distance) * magnification;
    const y = H / 2 + (ay - H / 2 - smoothFront[1] * distance) * magnification;
    const yaw = Math.abs(Math.atan2(smoothFront[0], smoothFront[2]));
    const pitch = Math.asin(clamp(-smoothFront[1], -1, 1));
    // ماتریس بعضی نسخه‌های Android در نیم‌رخ yaw را نزدیک صفر گزارش می‌کند.
    // جابه‌جایی نوک بینی نسبت به مرکز چشم‌ها یک شاهد تصویری مستقل برای occlusion است.
    const rawVisualYaw = clamp(((tip.x - midEye.x) / Math.max(1, faceW)) * 2.4, -1, 1);
    const visualYaw = this.f.visualYaw.filter(rawVisualYaw, t);
    // پهنای پل بینی: همان تلهٔ پهنای صورت — تقسیم بر projectedEyeAxis در نیم‌رخ
    // دوباره تصحیح می‌کند و عدد را باد می‌دهد. برابرسازی با مدلِ برازش‌شده را
    // هم استفاده نمی‌کنیم چون پلِ بینی باریک است و خطای لندمارک سهمِ بزرگی دارد؛
    // فقط مقیاسِ متریک و همان بندِ frontalEnough که پایین‌تر می‌آید.
    const rawNoseWmm = pairPx(lms, P.noseSideL, P.noseSideR, (p) => this.px(p)) / scale;
    const noseWmm = this.f.noseW.filter(rawNoseWmm, t);
    // Estimate a small bridge correction before a scan. Hold it across
    // turns and blinks. Discard history after tracking loss or a large jump.
    if (!this.pose || relock) this.bridgeSamples = [];
    let bridgeMm = relock ? 0 : (this.pose?.bridgeMm ?? 0);
    if (trustFit && frontal && eyesOpen && headFit.rmsMm < 6 && headFit.inlierRatio > .65) {
      const offset = bridgeOffset(headFit);
      if (offset != null) {
        this.bridgeSamples.push(offset);
        if (this.bridgeSamples.length > 9) this.bridgeSamples.shift();
        if (this.bridgeSamples.length >= 5) {
          const target = clamp(median(this.bridgeSamples), -1, 1);
          bridgeMm += (target - bridgeMm) * .18;
        }
      }
    }
    const profileEvidence = Math.max(yaw, Math.abs(visualYaw));
    const scaleConfidence = (this.pdLocked || !this.autoPd) && faceW / W >= 0.28 && profileEvidence < 0.35 && scaleSolution.agreement > 0.86
      ? "high" : faceW / W >= 0.22 && profileEvidence < 0.7 && scaleSolution.agreement > 0.62 ? "estimated" : "low";

    const pose = {
      x, y, z, scale: s, q: this.q, front: smoothFront, camZ, focalPx,
      iris, irisDiaPx: irisDia, faceW,
      faceWmm: faceWmmEst,
      faceHmm: Math.hypot(chin.x - this.px(lms[10]).x, chin.y - this.px(lms[10]).y) / scale,
      noseWmm, bridgeMm,
      chinPx: chin, pdMm, autoPd: this.autoPd, pdLocked: this.pdLocked,
      landmarkPx: (i) => this.px(lms[i]),
      vgMm: this.vg,
      landmarks: lms,
      eyes: { l: eyeL, r: eyeR },
      nose: { x: nose.x, y: nose.y },
      chin: { x: chin.x, y: chin.y },
      tip: { x: tip.x, y: tip.y },
      quality: {
        frontal: front[2], yaw, visualYaw, pitch, size: faceW / W, scaleConfidence,
        faceWidthReliable: !!this.faceWidthReliable,
        hint: faceW / W < 0.28 ? "closer" : Math.max(yaw, Math.abs(visualYaw)) > 0.78 || front[2] < 0.42 ? "frontal" : Math.abs(pitch) > 0.42 ? "level" : bridgeY / Math.max(1, iris) > 0.9 ? "down" : null,
      },
      // برازشِ چگال برای موتورِ نشستن (Stage/seating) — شامل چرخش، مقیاس و کیفیت
      headFit: trustFit ? headFit : null,
      seatSource: trustFit ? "dense-468" : "pd-fallback",
      stable: !relock,
      mirrored: !this.photoMode && this.camera.isMirrored,
      facing: this.camera.facing,
    };
    this.pose = pose;
    return pose;
  }

  async processImage(img) {
    if (!this.landmarker) return null;
    const cv = this._imgCv || (this._imgCv = document.createElement("canvas"));
    const max = 1280;
    const k = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    cv.width = Math.round((img.naturalWidth || img.width) * k);
    cv.height = Math.round((img.naturalHeight || img.height) * k);
    const ctx = cv.getContext("2d");
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    try {
      await this.landmarker.setOptions({ runningMode: "IMAGE" });
      const res = this.landmarker.detect(cv);
      if (!res?.faceLandmarks?.length) return null;
      this.resetTracking();
      this.W = cv.width;
      this.H = cv.height;
      this.photoMode = true;
      this.imageResult = res;
      this.pose = this.solve(res, performance.now());
      return { pose: this.pose, canvas: cv };
    } catch (e) {
      this.log("image-error", e.message);
      return null;
    } finally {
      await this.landmarker.setOptions({ runningMode: "VIDEO" });
      this.lastVideoTime = -1;
    }
  }

  segmentHair(dstCanvas) {
    if (!this.segmenter || (!this.video.videoWidth && !this.photoMode)) return false;
    try {
      const res = this.segmenter.segmentForVideo(this.video, performance.now());
      const mask = res.categoryMask;
      const d = mask.getAsUint8Array();
      const mw = mask.width || 256, mh = mask.height || 256;
      const ctx = dstCanvas.getContext("2d", { willReadFrequently: true });
      if (dstCanvas.width !== mw || dstCanvas.height !== mh) { dstCanvas.width = mw; dstCanvas.height = mh; }
      const img = ctx.createImageData(mw, mh);
      const o = img.data;
      for (let i = 0; i < d.length; i++) {
        const k = i * 4;
        o[k] = o[k + 1] = o[k + 2] = 255;
        o[k + 3] = d[i] === 1 ? 255 : 0;
      }
      ctx.putImageData(img, 0, 0);
      mask.close?.();
      return true;
    } catch (e) {
      this.segmenter = null;
      this.hairFailed = true;
      this.log("hair-error", e.message);
      return false;
    }
  }
}

function mid(a, b, c) {
  const xs = [a.x, b.x, ...(c ? [c.x] : [])].filter((v) => v != null);
  const ys = [a.y, b.y, ...(c ? [c.y] : [])].filter((v) => v != null);
  return { x: xs.reduce((s, v) => s + v, 0) / xs.length, y: ys.reduce((s, v) => s + v, 0) / ys.length };
}

function quatFrom(res, lms, g, toPx) {
  const m = res.facialTransformationMatrixes?.[0]?.data;
  if (m && m.length === 16) {
    try {
      const q = quatFromMat4(m);
      if (q) {
        const front = applyQ(q, [0, 0, 1]);
        if (isFinite(q[0]) && front[2] > 0.02) return q;
      }
    } catch {}
  }
  return quatGeometric(lms, g, toPx);
}

function quatFromMat4(m) {
  if (!Array.from(m).every(Number.isFinite)) return null;
  m = Array.from(m);
  for (const col of [0, 4, 8]) {
    const len = Math.hypot(m[col], m[col + 1], m[col + 2]);
    if (len < 1e-6) return null;
    for (let i = 0; i < 3; i++) m[col + i] /= len;
  }
  const m00 = m[0], m01 = m[4], m02 = m[8];
  const m10 = m[1], m11 = m[5], m12 = m[9];
  const m20 = m[2], m21 = m[6], m22 = m[10];
  const tr = m00 + m11 + m22;
  let q;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  const n = Math.hypot(...q);
  return n > 1e-6 ? q.map((v) => v / n) : null;
}

function quatGeometric(lms, g, toPx) {
  const roll = -Math.atan2(toPx(lms[263]).y - toPx(lms[33]).y, toPx(lms[263]).x - toPx(lms[33]).x);
  const faceW = Math.max(1, Math.abs(toPx(lms[454]).x - toPx(lms[234]).x));
  const yawN = clamp(((toPx(lms[4]).x - g.midEye.x) / faceW) * 1.9, -0.6, 0.6);
  const pitchN = clamp(1.25 * ((toPx(lms[4]).y - g.midEye.y) / Math.max(1, g.faceW)) - 0.22, -0.45, 0.45);
  return eulerToQuat(pitchN, yawN, roll);
}

function eulerToQuat(pitch, yaw, roll) {
  const c1 = Math.cos(pitch / 2), c2 = Math.cos(yaw / 2), c3 = Math.cos(roll / 2);
  const s1 = Math.sin(pitch / 2), s2 = Math.sin(yaw / 2), s3 = Math.sin(roll / 2);
  return [
    s1 * c2 * c3 - c1 * s2 * s3,
    c1 * s2 * c3 + s1 * c2 * s3,
    c1 * c2 * s3 + s1 * s2 * c3,
    c1 * c2 * c3 - s1 * s2 * s3,
  ];
}

export function applyQ(q, v) {
  const [x, y, z, w] = q;
  const ix = w * v[0] + y * v[2] - z * v[1];
  const iy = w * v[1] + z * v[0] - x * v[2];
  const iz = w * v[2] + x * v[1] - y * v[0];
  const iw = -x * v[0] - y * v[1] - z * v[2];
  return [
    ix * w + iw * -x + iy * -z - iz * -y,
    iy * w + iw * -y + iz * -x - ix * -z,
    iz * w + iw * -z + ix * -y - iy * -x,
  ];
}
