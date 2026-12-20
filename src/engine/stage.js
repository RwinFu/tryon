/**
 * stage.js — صحنهٔ سه‌بعدی، نورپردازی تطبیقی، سایهٔ تماسی و ترکیب نهایی
 * بازطراحی ۲۰۲۶: پشتیبانی کامل از دوربین جدید، mirror صحیح، و مدیریت حافظه بهتر
 */

import { createFrameObject } from "../frame/index.js";
import { buildStudioEnvironment } from "../frame/materials.js";
import { createHeadOccluder, applyHeadOccluder, headOccluderParams } from "./occluder.js";
import { applyQ } from "./tracking.js";
import { bridgeSeatAdjustment } from "./fit.js";
import { seatOffsetsFor, seatToPose } from "./seating.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function convexHull(points) {
  const pts = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [], upper = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), p) <= 0) lower.pop();
    lower.push(p);
  }
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop(); upper.pop();
  return lower.concat(upper);
}

/**
 * کانتور باریک بینی برای compositing نیم‌رخ. عمداً هرگز تا چشم دور امتداد
 * پیدا نمی‌کند؛ آن روش در موبایل تکهٔ بزرگی از گونه را روی عدسی paste می‌کرد.
 */
export function faceOcclusionPolygon(pose) {
  if (!pose?.landmarkPx) return null;
  const matrixYaw = pose.quality?.yaw || 0;
  const visualYaw = pose.quality?.visualYaw || 0;
  const yaw = Math.max(Math.abs(matrixYaw), Math.abs(visualYaw));
  if (yaw < 0.16) return null;
  const tip = pose.landmarkPx(4);
  const midEyeX = pose.eyes ? (pose.eyes.l.x + pose.eyes.r.x) / 2 : tip?.x || 0;
  const side = Math.sign(visualYaw || (tip?.x || 0) - midEyeX || pose.front?.[0] || 1);
  // فقط نقاط خود بینی. ترتیب FaceMesh یک polygon معتبر نیست؛ hull محدب از
  // self-intersection و مثلث‌های روشن/تیره‌ای که در اسکرین‌شات دیده شد جلوگیری می‌کند.
  const ids = [168, 6, 197, 195, 5, 4, 2, 98, 327];
  const raw = ids.map((id) => pose.landmarkPx(id)).filter(Boolean);
  if (raw.length < 6) return null;
  const pts = convexHull(raw);
  if (pts.length < 4) return null;
  const pad = clamp((yaw - 0.16) * 4, 0, 1.8);
  return pts.map((p) => ({ x: p.x - side * pad, y: p.y }));
}

// A small static room for phones. Three filters the equirectangular map
// once, while exposure continues to follow the incoming camera image.
function mobileRoom(THREE) {
  const cv = document.createElement("canvas");
  cv.width = 256;
  cv.height = 128;
  const c = cv.getContext("2d");
  const ramp = c.createLinearGradient(0,0,0,128);
  ramp.addColorStop(0,"#a9adb2");
  ramp.addColorStop(.42,"#72757a");
  ramp.addColorStop(.55,"#353231");
  ramp.addColorStop(1,"#171619");
  c.fillStyle = ramp;
  c.fillRect(0,0,256,128);
  c.fillStyle = "#fff9ec";
  c.fillRect(158,24,66,8);
  c.fillRect(222,41,9,38);
  c.fillStyle = "#d9eaff";
  c.fillRect(98,36,13,35);
  const texture = new THREE.CanvasTexture(cv);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Stage {
  /**
   * @param {{canvas:HTMLCanvasElement, THREE:any, quality?:string, lights?:boolean, shadow?:boolean, env?:boolean, video?:HTMLVideoElement, camera?:any, vertexDistance?:number}} opts
   */
  constructor(opts) {
    this.THREE = opts.THREE;
    const THREE = this.THREE;
    this.opts = opts;
    this.quality = opts.quality || "high";
    this.cameraModule = opts.camera || null; // ماژول دوربین جدید
    this.video = opts.video || opts.camera?.video || null;

    this.renderer = new THREE.WebGLRenderer({
      canvas: opts.canvas,
      alpha: true,
      antialias: true,
      powerPreference: "high-performance",
      preserveDrawingBuffer: true,
    });
    this.pixelRatio = opts.pixelRatio ?? (Math.min(this.quality === "lite" ? 1.5 : 2, (typeof devicePixelRatio === "number" ? devicePixelRatio : 1) || 1));
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setClearColor(0x000000, 0);
    if ("outputColorSpace" in this.renderer) this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = "neutral" in THREE ? THREE.NeutralToneMapping : THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 1, 20000);
    this.group = new THREE.Group();
    this.scene.add(this.group);

    // نورها - تنظیم شده برای هم‌رنگ‌سازی با اتاق
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x2a2f38, this.quality === "lite" ? 1.05 : 0.7);
    this.scene.add(this.hemi);
    this.key = new THREE.DirectionalLight(0xffffff, 1.15);
    this.key.position.set(-1.2, 2.4, 3);
    this.scene.add(this.key);
    this.rim = new THREE.DirectionalLight(0xdfe8ff, 0.35);
    this.rim.position.set(1.6, 0.6, -2.4);
    this.scene.add(this.rim);

    this.frame = null;
    this.frameKey = "";
    this.product = null;
    this.seat = null; // آخرین نشستنِ محاسبه‌شده (برای سایهٔ تماسی و گزارش)
    this.W = 0;
    this.H = 0;
    this.camZ = 900;
    this.match = { exp: 1, tint: [1, 1, 1], dir: [-0.3, 0.6] };
    this._mirrored = true; // پیش‌فرض سلفی آینه‌ای
    this.tryOnZoom = 1;
    this._cameraCanvas = null;
    this.cameraTexture = null;
  }

  // ─── محیط نوری ───
  buildEnv(force) {
    if (this.opts.env === false || (force && this.quality === "lite")) return;
    if (this.envBuilt && !force) return;
    try {
      const next = this.quality === "lite" ? mobileRoom(this.THREE) : buildStudioEnvironment(this.THREE, this.renderer, {
        warmth: 0.15,
        tint: this.envTint,
        gain: this.envGain ?? 1,
      });
      this.env?.dispose?.();
      this.env = next;
      this.scene.environment = this.env;
      this.envBuilt = true;
    } catch { this.envBuilt = false; }
  }

  // ─── اندازه ───
  resize(w, h) {
    if (!w || !h) return false;
    // The WebGL canvas owns its backing store. Camera and landmark canvases
    // stay in logical video pixels, even after a second resize or photo.
    const lite = this.quality === "lite";
    const budget = lite ? 1250000 : 3200000;
    const ratio = this.opts.pixelRatio ?? Math.max(1,
      Math.min(this.pixelRatio,lite ? 1.5 : 2,Math.sqrt(budget/(w*h))));
    if (this.W === w && this.H === h && this.renderer.getPixelRatio() === ratio) return false;
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.W = w; this.H = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.applyCamera();
    // updateBackground disposes and replaces the texture when dimensions change.
    return true;
  }

  applyCamera() {
    const z = Math.max(120, this.camZ);
    this.camera.fov = (2 * Math.atan(this.H / (2 * z)) * 180) / Math.PI;
    this.camera.near = Math.max(1, z * 0.02);
    this.camera.far = z * 12;
    this.camera.position.set(0, 0, z);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateProjectionMatrix();
  }

  // ─── آینه ───
  setMirrored(mirrored) {
    this._mirrored = !!mirrored;
    // CSS variable برای تمام canvasها
    if (this.opts.canvas?.parentElement) {
      this.opts.canvas.parentElement.style.setProperty("--vt-mirror", mirrored ? "-1" : "1");
    }
    return this._mirrored;
  }

  updateVideoRef(videoOrCamera) {
    if (!videoOrCamera) return;
    if (videoOrCamera.video) {
      this.cameraModule = videoOrCamera;
      this.video = videoOrCamera.video;
      this.setMirrored(videoOrCamera.isMirrored ?? videoOrCamera.mirrored ?? true);
    } else if (videoOrCamera.tagName === "VIDEO") {
      this.video = videoOrCamera;
    }
    if (this.opts) this.opts.video = this.video;
  }

  // ─── فریم ───
  setProduct(product, { quality, envIntensity } = {}) {
    if (product.glb) return this.loadExternal(product, { quality, envIntensity });
    return this.buildProcedural(product, { quality, envIntensity });
  }

  async loadExternal(product, { quality, envIntensity } = {}) {
    const THREE = this.THREE;
    this.disposeFrame();
    const token = this._token;
    this.pending = product.glb;
    try {
      const { loadGLB, tintGLB, disposeGLB } = await import("../frame/loaders.js");
      const total = product.widthMM || product.spec?.totalWidth || (product.spec?.lensW ? 2 * product.spec.lensW + (product.spec.dbn || 0) : 138);
      const bundle = await loadGLB(product.glb, THREE, {
        totalWidth: total,
        rotateDeg: product.glbRotation,
        offset: product.glbOffset,
        scale: product.glbScale,
      });
      if (product.color || product.metalColor) tintGLB(bundle, { color: product.color, metalColor: product.metalColor });
      if (token !== this._token) { disposeGLB(bundle); return; }
      bundle.group.traverse((o) => {
        if (o.isMesh) { o.renderOrder = 1; o.matrixAutoUpdate = true; }
      });
      this.group.add(bundle.group);
      const headOptions = { frameHalfWidth: bundle.meta.size[0] / 2, vertexDistance: this.opts.vertexDistance };
      const head = createHeadOccluder(THREE, headOccluderParams(headOptions));
      bundle.group.add(head);
      this.frame = {
        group: bundle.group, meta: bundle.meta,
        dispose: () => disposeGLB(bundle),
        setVariant: next => tintGLB(bundle, next),
        fitHead: (faceWmm, vertexDistance) => applyHeadOccluder(head, headOccluderParams({ ...headOptions, faceWmm, vertexDistance })),
      };
      this.frameMeta = bundle.meta;
      this.shadowPath = [];
      this.product = product;
      this.pending = null;
      this.onFrame?.(bundle.meta);
    } catch (e) {
      if (token !== this._token) return;
      this.pending = null;
      this.onFrameError?.(e);
      this.buildProcedural(product, { quality, envIntensity });
    }
  }

  buildProcedural(product, { quality, envIntensity } = {}) {
    this.product = product;
    this.disposeFrame();
    const THREE = this.THREE;
    const spec = product.spec || product;
    const obj = createFrameObject(THREE, { ...product, spec }, {
      quality: quality || this.quality,
      envIntensity: envIntensity ?? 1,
      onTexture: () => { if (this.frame === obj) this.onTexture?.(); },
      occluder: true,
      vertexDistance: this.opts.vertexDistance,
    });
    this.frame = obj;
    this.group.add(obj.group);
    this.shadowPath = obj.group.userData.meta.silhouette.filter(({ name }) => /^(rim|lowrim|brow|bridge|topbar)/.test(name));
    this.frameMeta = obj.group.userData.meta;
    this.onFrame?.(this.frameMeta);
    return obj;
  }

  setColor(product) {
    if (!this.frame) return;
    const spec = product.spec || product;
    const next = { ...spec, ...pick(product, ["finish","color","lens","metalTint","metalColor","accentColor","translucent"]) };
    this.frame.setVariant(next);
  }

  disposeFrame() {
    this._token = (this._token || 0) + 1;
    this.pending = null;
    this.seat = null;
    this.shadowPath = [];
    if (!this.frame) return;
    this.group.remove(this.frame.group);
    this.frame.dispose();
    this.frame = null;
  }

  // ─── تطبیق نور ───
  matchLight(sample) {
    if (!sample) return;
    const s = sample.getContext ? sample : null;
    if (!s) return;
    const N = 32;
    const c = document.createElement("canvas");
    c.width = c.height = N;
    const x = c.getContext("2d", { willReadFrequently: true });
    try { x.drawImage(sample, 0, 0, N, N); } catch { return; }
    const d = x.getImageData(0, 0, N, N).data;
    let lum = 0, r = 0, g = 0, b = 0, left = 0, right = 0, top = 0, bot = 0, n = 0;
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const k = (j * N + i) * 4;
        const R = d[k], G = d[k + 1], B = d[k + 2];
        const L = (R * 0.299 + G * 0.587 + B * 0.114) / 255;
        if (L > 0.05 && L < 0.97) {
          lum += L; r += R; g += G; b += B; n++;
          if (i < N / 2) left += L; else right += L;
          if (j < N / 2) top += L; else bot += L;
        }
      }
    }
    if (!n) return;
    const m = this.match;
    const meanLum = clamp(lum / n, 0.05, 0.95);
    const targetExp = clamp((meanLum / 0.5) ** 0.35, 0.75, 1.2);
    m.exp = m.exp * 0.82 + targetExp * 0.18;
    m.tint = [
      m.tint[0] * 0.85 + clamp(r / n / (g / n || 1), 0.8, 1.25) * 0.15,
      1,
      m.tint[2] * 0.85 + clamp(b / n / (g / n || 1), 0.8, 1.25) * 0.15,
    ];
    const blend = (v, i) => m.dir[i] * 0.65 + clamp(v, -0.7, 0.7) * 0.35;
    m.dir = [blend((right - left) / (right + left || 1), 0), blend((top - bot) / (top + bot || 1), 1)];
    this.renderer.toneMappingExposure = m.exp;
    const tint = new this.THREE.Color().setRGB(m.tint[0], 1, m.tint[2], this.THREE.SRGBColorSpace || undefined);
    this.key.color = tint;
    this.key.intensity = 0.65 + 0.75 * (1 - meanLum) + m.exp * 0.2;
    this.hemi.intensity = 0.45 + 0.6 * meanLum;
    this.key.position.set(-1.4 + m.dir[0] * 3.4, 2.2 - m.dir[1] * 2.2, 3);

    const targetEnv = clamp(0.55 + meanLum * 0.9, 0.5, 1.45);
    m.envI = (m.envI ?? targetEnv) * 0.8 + targetEnv * 0.2;
    this.scene.environmentIntensity = m.envI;
    if (this.envBuilt && this.quality !== "lite") {
      const tintNow = [m.tint[0], 1, m.tint[2]].map((v) => clamp(0.62 + v * 0.42, 0.6, 1.4));
      const drift = tintNow.reduce((a, v, i) => a + Math.abs(v - (this.envTint?.[i] ?? v)), 0);
      const levelDrift = Math.abs((this.envGain ?? 1) - targetEnv);
      const now = typeof performance !== "undefined" ? performance.now() : 0;
      if ((drift > 0.18 || levelDrift > 0.24) && now - (this.envAt || 0) > 4000) {
        this.envTint = tintNow;
        this.envGain = targetEnv;
        this.envAt = now;
        this.buildEnv(true);
      }
    }
  }

  // ─── پس‌زمینه: فریم دوربین برای عدسی‌های شفاف ───
  updateBackground(source, shadow) {
    const THREE = this.THREE;
    if (!this._cameraCanvas) this._cameraCanvas = document.createElement("canvas");
    const cv = this._cameraCanvas;
    if (cv.width !== this.W || cv.height !== this.H) {
      this.cameraTexture?.dispose();
      this.cameraTexture = null;
      cv.width = this.W;
      cv.height = this.H;
    }
    const ctx = cv.getContext("2d");
    // اگر دوربین mirrored است، باید پس‌زمینه را هم mirror کنیم تا با CSS هماهنگ باشد
    // اما transmission shader از background استفاده می‌کند که باید با تصویر واقعی هماهنگ باشد
    // چون تمام canvasها با CSS mirror می‌شوند، اینجا بدون mirror می‌کشیم - CSS خودش mirror می‌کند
    // اما برای اینکه سایه درست بیفتد، باید همان mapping را استفاده کنیم
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,this.W,this.H);
    ctx.drawImage(source, 0, 0, this.W, this.H);
    if (shadow) ctx.drawImage(shadow, 0, 0, this.W, this.H);

    if (!this.cameraTexture) {
      this.cameraTexture = new THREE.CanvasTexture(cv);
      this.cameraTexture.colorSpace = THREE.SRGBColorSpace;
      this.cameraTexture.generateMipmaps = false;
      this.cameraTexture.minFilter = THREE.LinearFilter;
      this.cameraTexture.magFilter = THREE.LinearFilter;
    }
    this.cameraTexture.needsUpdate = true;
    this.scene.background = this.cameraTexture;
  }

  // زوم فقط اندازهٔ مدل را عوض می‌کند؛ anchor بینی و تصویر دوربین ثابت می‌مانند.
  setTryOnZoom(value) {
    this.tryOnZoom = clamp(Number(value) || 1, 0.86, 1.18);
    return this.tryOnZoom;
  }

  // ─── جای‌گذاری فریم ───
  /** آفستِ نشستن (کش‌شده) + تبدیل به مختصاتِ صحنه برای همین pose */
  seatFor(pose) {
    const spec = this.product?.spec || this.product;
    if (!spec || !pose) return null;
    if (this._seatSpec !== spec || this._seatScan !== this.scanFit) {
      this._seatScan = this.scanFit;
      this._seatSpec = spec;
      this._seatOffsets = seatOffsetsFor(spec, this.scanFit);
    }
    if (!this._seatOffsets) return null;
    try {
      return seatToPose(this._seatOffsets, pose, this.W, this.H, {
        camZ: this.camZ,
        vgMm: pose.vgMm,
        q: pose.q,
        // مقیاسِ صاف‌شدهٔ tracker (نه scaleِ خامِ برازش) تا اندازهٔ فریم نلرزد
        scale: pose.scale,
      });
    } catch {
      return null;
    }
  }

  place(pose) {
    if (!this.frame || !pose) return;
    this.camZ = pose.camZ || this.camZ;
    this.applyCamera();
    const k = (this.camZ - pose.z) / this.camZ;
    const g = this.frame.group;
    // اگر pose.mirrored مشخص است، آن را به stage اعمال کن
    if (pose.mirrored !== undefined && pose.mirrored !== this._mirrored) {
      this.setMirrored(pose.mirrored);
    }
    // پیکسل ویدیو (مبدأ بالا-چپ، y رو به پایین) → فضای صحنه (مبدأ مرکز، y رو به بالا)
    // اگر mirrored است، x را معکوس می‌کنیم؟ نه، pose.x از تصویر unmirrored می‌آید
    // اما CSS کل stage را mirror می‌کند، پس محاسبه همان می‌ماند
    // فقط اگر mirrored نباشد، باید x را نسبت به مرکز معکوس نکنیم - اما pose از تصویر واقعی است
    // برای سادگی: pose.x را همان نگه می‌داریم، CSS mirror همه چیز را درست می‌کند
    // ── نشستنِ فریم ─────────────────────────────────────────────────────
    // مسیرِ نو: آفستِ نشستن (پل/بالشتک روی بینی) یک‌بار از هندسهٔ خودِ فریم و
    // مدلِ کاملِ صورت حساب می‌شود، سپس با چرخش/مقیاسِ همان pose به صحنه می‌آید.
    // مسیرِ قدیمی (اصلاحِ سادهٔ پل) فقط بازگشتِ امن است.
    // A vendor GLB has no procedural bridge anchors. Respect its own
    // normalized front plane, offset and physical width.
    const seat = this.frameMeta?.source === "glb" ? null : this.seatFor(pose);
    if (seat) {
      g.position.set(seat.x, seat.y, seat.z);
      g.scale.setScalar(seat.scale * this.tryOnZoom);
      g.quaternion.set(seat.q[0], seat.q[1], seat.q[2], seat.q[3]);
      this.seat = seat;
    } else {
      const adjust = bridgeSeatAdjustment(pose, this.product?.spec || this.product);
      g.position.set(
        (pose.x - this.W / 2) * k,
        (this.H / 2 - pose.y) * k + adjust.yMm * pose.scale * k,
        pose.z + adjust.zMm * pose.scale,
      );
      g.scale.setScalar(pose.scale * this.tryOnZoom);
      g.quaternion.set(pose.q[0], pose.q[1], pose.q[2], pose.q[3]);
      this.seat = null;
    }
    this.frame.fitHead?.(pose.faceWmm, this.opts.vertexDistance);
    g.visible = true;
  }

  hide() {
    if (this.frame) this.frame.group.visible = false;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  // ─── سایه تماسی ───
  drawContactShadow(ctx, pose, { opacity = 0.1, blur = 2.8, offset } = {}) {
    const g = this.frame?.group;
    if (!this.shadowPath?.length || !pose || !g?.visible || ctx.__noShadow) return false;
    // Use exactly the visible frame transform, including manual zoom.
    const q = g.quaternion.toArray();
    const s = g.scale.x;
    const { x: px, y: py, z: pz } = g.position;
    const projected = s * this.camZ / Math.max(20, this.camZ - pz);
    const unit = clamp(projected / 2, 0.45, 2.4);
    const light = this.match.dir;
    offset ||= [(-light[0] * 2.2 + (pose.front?.[0] || 0) * 1.4) * unit, (2.2 + light[1] * 1.8) * unit];
    const W = this.W, H = this.H;
    const cv = this._shCv || (this._shCv = document.createElement("canvas"));
    const ratio = this.quality === "lite" ? 0.5 : 1;
    const w = Math.ceil(W * ratio), h = Math.ceil(H * ratio);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const c = cv.getContext("2d");
    c.setTransform(w / W, 0, 0, h / H, 0, 0);
    c.clearRect(0, 0, W, H);
    c.lineCap = "round"; c.lineJoin = "round";
    c.strokeStyle = `rgba(12,8,6,${opacity})`;
    for (const stroke of this.shadowPath) {
      const contact = stroke.name.startsWith("bridge");
      const fall = contact ? 0.4 : 1;
      c.filter = `blur(${blur * unit * ratio * (contact ? 0.55 : 1)}px)`;
      c.lineWidth = clamp(stroke.sw * projected * 0.72, 0.65, 4.5 * unit);
      c.beginPath();
      let started = false;
      for (let i = 0; i < stroke.path.length; i += ratio === 1 || contact ? 1 : 2) {
        const p = stroke.path[i];
        if (!p) continue;
        const r = applyQ(q, [p.x * s, p.y * s, p.z * s]);
        const wp = [r[0] + px, r[1] + py, r[2] + pz];
        const depth = this.camZ - wp[2];
        if (depth < 20) continue;
        const f = this.camZ / depth;
        const sx = W / 2 + wp[0] * f + offset[0] * fall;
        const sy = H / 2 - wp[1] * f + offset[1] * fall;
        if (!started) { c.moveTo(sx, sy); started = true; } else c.lineTo(sx, sy);
      }
      started && c.stroke();
    }
    c.filter = "none";
    // Clip to the actual face outline so neither rim shades the background.
    if (pose.landmarkPx && pose.landmarks?.length >= 468) {
      const oval = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109,4];
      const hull = convexHull(oval.map(i => pose.landmarkPx(i)));
      c.save();
      c.globalCompositeOperation = "destination-in";
      c.filter = `blur(${1.5 * unit * ratio}px)`;
      c.fillStyle = "#000";
      c.beginPath();
      hull.forEach(({x, y}, i) => i ? c.lineTo(x, y) : c.moveTo(x, y));
      c.closePath();
      c.fill();
      c.restore();
    }
    const faceR = Math.max(30, pose.faceW * 0.52), cx = (pose.eyes.l.x + pose.eyes.r.x) / 2, cy = pose.nose.y + faceR * 0.42;
    const grad = c.createRadialGradient(cx, cy - faceR * 0.35, faceR * 0.15, cx, cy, faceR * 1.5);
    c.globalCompositeOperation = "destination-in";
    grad.addColorStop(0, "rgba(0,0,0,1)");
    grad.addColorStop(0.72, "rgba(0,0,0,.9)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = grad;
    c.fillRect(0, 0, W, H);
    c.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.drawImage(cv, 0, 0, W, H);
    ctx.restore();
    return true;
  }

  /**
   * بخشی از ویدیوی واقعی بینی را روی GL برمی‌گرداند. در نیم‌رخ، بینی باید لنز
   * دورتر را بپوشاند؛ depth-only head برای دسته‌هاست و به جلوی عدسی نمی‌رسد.
   */
  drawFaceOcclusion(ctx, pose, source = this.video) {
    if (!ctx || !pose?.landmarkPx || !source || !this.W || !this.H) return false;
    const pts = faceOcclusionPolygon(pose);
    if (!pts) return false;
    ctx.save();
    ctx.beginPath();
    pts.forEach((p, i) => {
      if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.clip();
    ctx.filter = "blur(0.45px)";
    try { ctx.drawImage(source, 0, 0, this.W, this.H); } catch { ctx.restore(); return false; }
    ctx.restore();
    return true;
  }

  drawHairLayer(ctx, maskCv) {
    if (!maskCv || !maskCv.width) return false;
    ctx.save();
    ctx.filter = "blur(2.6px)";
    ctx.drawImage(maskCv, 0, 0, this.W, this.H);
    ctx.filter = "none";
    ctx.globalCompositeOperation = "source-in";
    if (this.video) ctx.drawImage(this.video, 0, 0, this.W, this.H);
    else if (this.opts.video) ctx.drawImage(this.opts.video, 0, 0, this.W, this.H);
    ctx.restore();
    return true;
  }

  dispose() {
    this.disposeFrame();
    this.cameraTexture?.dispose();
    this.env?.dispose?.();
    this.renderer.dispose();
    this._cameraCanvas = null;
    this._shCv = null;
  }
}

function pick(o, keys) {
  const out = {};
  for (const k of keys) if (o[k] !== undefined) out[k] = o[k];
  return out;
}
