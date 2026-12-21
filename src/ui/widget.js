/**
 * widget.js — <virtual-tryon> : کامپوننت قابل جاسازی برای سایت فروشگاه
 *
 * دو حالت:  mode="overlay" (تمام‌صفحه، با دکمهٔ فراخوانی)  |  mode="inline" (کارت داخل صفحهٔ محصول)
 * رویدادها روی عنصر dispatch می‌شوند تا فروشگاه به سبد خرید/آنالیتیکس وصل کند:
 *   tryon:ready · tryon:product · tryon:variant · tryon:snapshot · tryon:cart · tryon:fit · tryon:error
 */
import { Stage } from "../engine/stage.js";
import { FaceTracker } from "../engine/tracking.js";
import { seatRows } from "../engine/seating.js";
import { FaceMeshScan, SHAPE_COPY, classifyShape, fitReport, scanPicks, scanMatch, frameWidth } from "../engine/fit.js";
import { FaceScan, frameQuality, measureFrame, headMeshFromLandmarks } from "../engine/face-scan.js";
import { packGLB, GLB_MIME } from "../frame/glb.js";
import { CATALOG, toEngineSpec, assetFidelity } from "../frame/retail.js";
import { renderThumbnails } from "../engine/thumbs.js";
import { t } from "../ui/i18n.js";
import cssText from "./styles.gen.js";
import * as THREE from "three";

const ICONS = {
  round: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><circle cx="15" cy="14" r="10"/><circle cx="49" cy="14" r="10"/><path d="M25 11h14"/></g></svg>',
  square: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><rect x="3" y="4" width="24" height="18" rx="5"/><rect x="37" y="4" width="24" height="18" rx="5"/><path d="M27 11h10"/></g></svg>',
  cateye: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><ellipse cx="15" cy="14" rx="12" ry="8" transform="rotate(-9 15 14)"/><ellipse cx="49" cy="14" rx="12" ry="8" transform="rotate(9 49 14)"/><path d="M26 11h12"/></g></svg>',
  aviator: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><path d="M4 6h22c0 9-4 15-11 15S4 15 4 6z"/><path d="M38 6h22c0 9-4 15-11 15s-11-6-11-15z"/><path d="M26 9h12"/></g></svg>',
  rectangle: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><rect x="2" y="7" width="26" height="13" rx="4"/><rect x="36" y="7" width="26" height="13" rx="4"/><path d="M28 12h8"/></g></svg>',
  browline: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><path d="M3 8h24"/><path d="M37 8h24"/><path d="M27 12h10" stroke-width="2"/><path d="M5 8c0 8 4 12 11 12s10-4 10-12M38 8c0 8 3 12 10 12s11-4 11-12" stroke-width="2"/></g></svg>',
  octagon: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="2.6"><path d="M9 5h12l6 6-6 7H9l-6-7z"/><path d="M43 5h12l6 6-6 7H43l-6-7z"/><path d="M27 12h10"/></g></svg>',
  shield: '<svg viewBox="0 0 64 26" width="46" height="19"><g fill="none" stroke="currentColor" stroke-width="3"><path d="M3 7h58c0 8-6 13-29 13S3 15 3 7z"/></g></svg>',
};

export const DEFAULT_CONFIG = {
  brand: { name: "اپتیک آروین", tagline: "پرو روی صورت", accent: "#9d2c1a", whatsapp: "", url: "" },
  lang: "fa",
  theme: "auto", // auto | light | dark
  mode: "overlay", // overlay | inline
  products: null, // آرایه یا URL به JSON
  features: {
    // شِلِ پیش‌فرض = همان چیزی که مشتری لازم دارد.
    photo: true,
    cart: true,
    thumbnails: true,
    hairLayer: true,
    contactShadow: true,
    lightMatch: true,
    // پنل‌های تحلیلی (برگهٔ فیت، اسکن صورت، عکس‌گرفتن، PD) پیش‌فرض خاموش‌اند
    // تا دیدِ مشتری خلوت بماند؛ فروشگاه با features روشنشان می‌کند.
    fitSheet: false,
    faceScan: false,
    snapshot: false,
    pd: false,
  },
  quality: "auto", // auto | high | lite
  cart: { mode: "event" }, // event | whatsapp | link
  tracking: { vertexDistance: 13, focalScale: 0.75, pd: 63, autoPd: true },
  assets: {},
  mountButton: null,
  watermark: true,
  deepLink: false, // نشانی صفحه را با #f= عوض نکند مگر فروشگاه خودش بخواهد
};

const Native = typeof HTMLElement === "function" ? HTMLElement : class {};

/**
 * عنصر <virtual-tryon> — خودکفا: سایه‌DOM، بدون CSS جهانی، بدون framework.
 * اگر HTMLElement وجود نداشته باشد (SSR/تست) کلاس فقط تعریف می‌ماند.
 */
export class VirtualTryOn extends Native {
  constructor() {
    super();
    this.root = this.attachShadow ? this.attachShadow({ mode: "open" }) : this;
    this.cfg = deepMerge(deepMerge({}, structuredCloneSafe(DEFAULT_CONFIG)), {});
    this.state = "idle";
    this.listeners = new Map();
  }

  /** ورودی اصلی از TryOn.init() */
  configure(cfg = {}) {
    const wasMounted = !!this.cfg.mounted;
    deepMerge(this.cfg, cfg);
    if (!wasMounted) {
      this.cfg.mounted = true;
      this.build();
      return this;
    }
    // پیکربندی بعد از chasب (init_element زودتر به DOM اضافه می‌شود): باید اعمال شود
    if (!this.booted) this.build();
    else {
      this.loadProducts();
      this.buildActions();
    }
    return this;
  }

  connectedCallback() {
    if (!this.cfg.mounted) this.configure({});
  }

  /* ─────────────────────────── ساخت DOM ─────────────────────────── */
  build() {
    const c = this.cfg;
    const L = (k) => t(c.lang, k);
    const f = c.features;
    // برگهٔ اختیاری فقط وقتی ساخته می‌شود که فروشگاه یکی از پنل‌ها را خواسته باشد.
    const panel = !!(f.fitSheet || f.faceScan);
    this.root.innerHTML = `<style>${cssText}</style>
<div class="wrap stage-wrap">
  ${c.mode === "overlay" ? `<button class="ghost" id="close" type="button" aria-label="${L("close")}"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button>` : ""}
  <div class="stage" part="stage">
    <canvas id="cv"></canvas>
    <canvas id="sh" style="mix-blend-mode:multiply"></canvas>
    <canvas id="gl"></canvas>
    <canvas id="oc"></canvas>
    <canvas id="mesh"></canvas>
    <div class="faceGuide" aria-hidden="true"><span></span></div>

    <div class="bar">
      <button class="ghost wide" id="camReturn" type="button" hidden><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3.5 8.5h3.2L8.4 6h7.2l1.7 2.5h3.2v10H3.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="13.2" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/></svg><span>${L("liveCam")}</span></button>
      ${f.faceScan ? `<button class="ghost wide" id="scanFit" type="button" hidden>${L("scanFace")}</button>` : ""}
      <span class="mark" id="mark"></span>
    </div>
    <div class="status" id="status" data-state="idle" role="status" aria-live="polite"><span></span></div>
    <div class="hint" id="hint" role="status" aria-live="polite"></div>
  </div>

  ${f.faceScan ? `<div id="scanDock" hidden>
    <div><strong id="scanLabel"></strong><b id="scanPct"></b></div>
    <progress id="scanMeter" max="1" value="0" aria-label="${L("scanFace")}"></progress>
    <span id="scanHint" role="status"></span>
    <button id="cancelScan" type="button">${c.lang === "fa" ? "لغو اسکن" : "Cancel scan"}</button>
  </div>` : ""}
  <div class="shelf" part="shelf">
    ${f.faceScan ? `<div class="scanActions"><button id="scanDetails" hidden type="button">${c.lang === "fa" ? "✓ مشاهدهٔ نتیجهٔ اسکن" : "✓ View scan results"}</button><button type="button" id="togglePicks" hidden></button></div>` : ""}
    <div class="shelfHead">
      <span class="prod" id="pName" dir="auto">${L("selectFrame")}</span>
      <span class="price" id="pPrice" dir="ltr"></span>
    </div>
    <span class="fitline" id="pFit" data-state="idle"><i></i><em></em></span>
    <div class="rail" id="rail" role="group" aria-label="${L("frames")}" tabindex="0"></div>
    <div class="swatches" id="swatches"></div>
    <button class="cta" id="addToCart" type="button">${L("addToCart")}</button>
  </div>

  <section class="gate" id="gate">
    <div class="gateCard" part="gate">
      <span class="gateMark" aria-hidden="true">${ICONS.cateye}</span>
      <h2>${esc(c.brand.name || L("title"))}</h2>
      <p class="sub">${L("gateSub")}</p>
      <div id="gateBody">
        <p class="gateProd" id="gateProduct" hidden></p>
        <div id="gateBusy"></div>
        <div class="gateActions">
          <button class="cta" id="start" type="button">${L("startCam")}</button>
          ${f.photo ? `<button class="link" id="photoStart" type="button">${L("photoLink")}</button>` : ""}
        </div>
      </div>
      <p class="priv"><span aria-hidden="true">✓</span>${L("privacy")}</p>
    </div>
  </section>
${panel ? `  <section class="sheet" id="sheet" role="dialog" aria-modal="false" aria-labelledby="sheetTitle">
    <h3 id="sheetTitle">${L("fitTitle")}</h3>
    <p class="lead">${L("fitLead")}</p>
    ${f.faceScan ? '<div id="shapeBox"></div>' : ""}
    <div class="specgrid" id="specGrid"></div>
    <div id="fitRows"></div>
    <div id="pdBox"></div>
    <div class="rowEnd"><button class="btn" id="sheetClose" type="button">${L("close")}</button></div>
  </section>` : ""}
</div>`;

    this.$ = (id) => this.root.getElementById(id);
    this.el = {
      wrap: this.root.querySelector(".wrap"),
      stage: this.root.querySelector(".stage"),
      cv: this.$("cv"),
      sh: this.$("sh"),
      gl: this.$("gl"),
      oc: this.$("oc"),
      mesh: this.$("mesh"),
      rail: this.$("rail"),
      sw: this.$("swatches"),
      gate: this.$("gate"),
      sheet: this.$("sheet"),
      hint: this.$("hint"),
      status: this.$("status"),
      close: this.$("close"),
      camReturn: this.$("camReturn"),
      mark: this.$("mark"),
      cta: this.$("addToCart"),
      start: this.$("start"),
      photoStart: this.$("photoStart"),
      gateBody: this.$("gateBody"),
      gateBusy: this.$("gateBusy"),
      gateProduct: this.$("gateProduct"),
    };
    this.ctx = {
      cv: this.el.cv.getContext("2d", { alpha: false }),
      sh: this.el.sh.getContext("2d"),
      oc: this.el.oc.getContext("2d"),
      mesh: this.el.mesh.getContext("2d"),
    };
    this.scan = new FaceMeshScan(this.el.mesh);
    // اسکن حرفه‌ای: چند ده فریمِ باکیفیت ⇒ PD/پل/عرض در میلی‌متر + مشِ سه‌بعدی
    this.faceScan = new FaceScan({ need: 45, shapeClassify: (m) => classifyShape(m) });
    this.scanner = this.faceScan; // نام قدیمیِ نقطهٔ ورودِ اسکن
    this.el.mark.textContent = c.brand.name || "";

    this.classList.add(c.mode === "inline" ? "mode-inline" : "mode-overlay");
    if (c.brand.accent) {
      this.style.setProperty("--vt-accent", c.brand.accent);
      this.style.setProperty("--vt-accent-2", lighten(c.brand.accent, 0.28));
    }
    this.setAttribute("theme", c.theme);
    this.lang = c.lang;
    if (c.lang === "fa" || c.lang === "ar") this.setAttribute("dir", "rtl");
    this.buildActions();
    this.bindUI();

    this.mount = c.mountButton ? document.querySelector(c.mountButton) : null;
    if (this.mount && c.mode === "overlay") {
      this.mountBtn = this.mount;
      this.mountListener = () => this.open();
      this.mount.addEventListener("click", this.mountListener);
    }
    if (c.mode === "inline") {
      this.el.gate.hidden = false;
    } else {
      this.hidden = true;
    }
    this.$("start").disabled = true;
    this.$("start").setAttribute("aria-busy", "true");
    this.loadProducts();
    if (c.theme === "auto") this.detectHostTheme();
  }

  /** دکمهٔ اصلیِ قفسه؛ با فلگِ سبد خاموش/روشن می‌شود. */
  buildActions() {
    const cta = this.el?.cta;
    if (!cta) return;
    cta.hidden = !this.cfg.features.cart;
    cta.textContent = t(this.cfg.lang, "addToCart");
  }

  detectHostTheme() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || "#fff";
      const m = bg.match(/\d+/g);
      if (!m) return;
      const lum = (0.299 * +m[0] + 0.587 * +m[1] + 0.114 * +m[2]) / 255;
      this.setAttribute("theme", lum > 0.6 ? "light" : "dark");
    } catch (e) {
      /* بی‌خطر */
    }
  }

  /* ─────────────────────────── محصولات ──────────────────────────── */
  loadProducts() {
    const requestId = (this.productRequestId || 0) + 1;
    this.productRequestId = requestId;
    this.productsLoaded = false;
    const promise = (async () => {
      const src = this.cfg.products;
      let items = null;
      if (typeof src === "string") {
        try {
          const response = await fetch(src, { headers: { accept: "application/json" } });
          if (!response.ok) throw new Error(`HTTP ${response.status} while loading ${src}`);
          const data = await response.json();
          items = Array.isArray(data) ? data : data.products || data.items;
        } catch (error) {
          this.emit("error", { where: "products", message: String(error.message || error) });
        }
      } else if (Array.isArray(src) && src.length) items = src;

      // اگر هم‌زمان کاتالوگ جدیدی تنظیم شده، پاسخ قدیمی را نادیده بگیر.
      if (requestId !== this.productRequestId) return this.products || [];
      this.products = (items && items.length ? items : CATALOG).map((p, i) => ({
        ...p,
        productImage: p.productImage?.startsWith("assets/")
          ? (this.cfg.baseURL || ".").replace(/\/$/,"") + "/" + p.productImage : p.productImage,
        id: String(p.id ?? i + 1),
        colors: p.colors?.length ? p.colors : [{ name: t(this.cfg.lang, "defaultColor") }],
        spec: p.spec && p.spec.lensW ? p.spec : toEngineSpec(p),
      }));
      this.productsLoaded = true;
      this.variant = 0;
      this.clearPicks();
      this.renderRail();
      const initialIndex = this.firstIndex();
      this.select(initialIndex, true);
      const wanted = this.cfg.sku || this.cfg.product || deepLinkId();
      const initialVariant = wanted ? this.products[initialIndex]?.colors?.findIndex((color) => String(color.sku || "") === String(wanted)) ?? -1 : -1;
      if (initialVariant > 0) {
        this.variant = initialVariant;
        this.renderSwatches();
        this.renderMeta();
      }
      const startButton = this.$?.("start");
      if (startButton && !this.starting) {
        startButton.disabled = false;
        startButton.removeAttribute("aria-busy");
      }

      if (wanted && !this.products.some((p) => this.matchesProduct(p, wanted))) {
        this.emit("error", { where: "product", sku: String(wanted), message: "product not found in catalog" });
      }
      return this.products;
    })();
    this.productsReady = promise;
    return promise;
  }

  matchesProduct(product, id) {
    const key = String(id ?? "");
    return (
      String(product.id) === key ||
      String(product.sku || "") === key ||
      product.name === key ||
      (product.colors || []).some((color) => String(color.sku || "") === key)
    );
  }

  /** محصول اول: شناسهٔ SKU/ID پیکربندی ← deep link ← ردیف اول */
  firstIndex() {
    const want = this.cfg.sku || this.cfg.product || deepLinkId();
    if (want) {
      const index = this.products.findIndex((product) => this.matchesProduct(product, want));
      if (index >= 0) return index;
    }
    return 0;
  }

  renderRail() {
    const rail = this.el.rail;
    rail.innerHTML = "";
    this.cards = this.products.map((p, i) => {
      const b = document.createElement("button");
      b.className = "card";
      b.type = "button";
      b.setAttribute("aria-pressed", "false");
      b.dataset.i = String(i);
      b.dataset.fidelity = assetFidelity(p).level;
      const label = `${p.brand ? p.brand + " · " : ""}${p.name || p.id}`;
      b.title = label;
      b.setAttribute("aria-label", label);
      b.innerHTML = ICONS[p.shape] || ICONS.square;
      if (p.productImage && this.cfg.features.thumbnails) {
        const image = new Image();
        image.alt = "";
        image.referrerPolicy = "no-referrer";
        image.decoding = "async";
        image.onerror = () => { b.textContent = p.modelCode || p.name; };
        image.onload = () => b.replaceChildren(image);
        image.src = p.productImage;
      }
      rail.appendChild(b);
      return b;
    });
    if (this.cfg.features.thumbnails && !this.products.some(p => p.productImage) && this.products.length > 1) this.makeThumbs();
  }

  /** تامبنیل‌ها از همان هندسهٔ سه‌بعدی رندر می‌شوند → فروشگاه لازم نیست عکس محصول آپلود کند */
  async makeThumbs() {
    try {
      // رندر تامبنیل خارج از مسیر شروع دوربین و فقط برای چند فریم اول.
      await new Promise((resolve) =>
        window.requestIdleCallback ? window.requestIdleCallback(resolve, { timeout: 1800 }) : setTimeout(resolve, 350),
      );
      if (this.dead || document.hidden || !this.products?.length) return;
      const count = Math.min(8, this.products.length);
      const cards = this.cards;
      const urls = await renderThumbnails(this.products.slice(0, count), {
        THREE,
        size: 160,
        quality: this.cfg.quality === "lite" ? "lite" : "high",
      });
      if (this.cards !== cards || this.dead) return;
      this.cards.slice(0, count).forEach((card, index) => {
        if (!urls[index]) return;
        const image = new Image();
        image.alt = "";
        image.decoding = "async";
        image.onload = () => {
          const svg = card.querySelector("svg");
          svg && svg.replaceWith(image);
        };
        image.src = urls[index];
      });
    } catch (error) {
      /* در دستگاه بدون WebGL آیکن‌های برداری می‌مانند. */
    }
  }

  select(i, silent) {
    if (!this.products?.length || !this.products[i]) return;
    const previousId = this.product?.id;
    this.byIndex = i;
    this.variant = 0;
    const p = this.products[i];
    if (String(previousId || "") !== String(p.id)) {
      this.fitSummary = "";
      this.fitRows = [];
      this.fitState = ["fitPending", "idle"]; // حکمِ فریمِ قبلی به فریمِ تازه نچسبد
      this.samples = [];
      this.$("fitRows") && (this.$("fitRows").innerHTML = "");
    }
    this.spec = toEngineSpec(p);
    this.product = p;
    this.cards?.forEach((c, k) => {
      c.setAttribute("aria-pressed", k === i ? "true" : "false");
      c.classList.toggle("rec", !!this.recommended?.includes(String(this.products[k].id)));
    });
    // کارتِ انتخاب‌شده به وسطِ ریل می‌آید تا لبه‌ها بریده به نظر نرسند.
    const card = this.cards?.[i];
    if (card && typeof card.scrollIntoView === "function") {
      try {
        card.scrollIntoView({ inline: "center", block: "nearest", behavior: silent ? "auto" : "smooth" });
      } catch {
        /* مرورگرِ قدیمی */
      }
    }
    if (this.cfg.deepLink && typeof location !== "undefined" && location.hash !== "#f=" + p.id) {
      try {
        history.replaceState(null, "", "#f=" + p.id);
      } catch (e) {}
    }
    this.renderSwatches();
    this.renderMeta();
    this.stage?.setProduct(this.displayProduct());
    this.rebuildShadow();
    this.renderPhoto();
    if (!silent) this.emit("product", { id: p.id, product: p });
  }

  setVariant(v) {
    if (!this.variants?.[v]) return;
    this.variant = v;
    [...this.el.sw.children].forEach((b, k) => b.setAttribute("aria-pressed", k === v ? "true" : "false"));
    const p = { ...this.product, ...this.variants[v] };
    this.stage?.setProduct(this.displayProduct());
    this.renderPhoto();
    this.renderMeta();
    this.emit("variant", { id: this.product.id, variant: this.variants[v], product: p });
  }

  /** محصولِ جاری: خودِ فریم با رنگِ انتخاب‌شده؛ هیچ افکتِ نمایشیِ اضافه‌ای روی عدسی. */
  displayProduct() {
    const product = { ...(this.product || {}), ...(this.variants?.[this.variant] || {}) };
    if (!product.lens) product.lens = "clear";
    return product;
  }

  renderSwatches() {
    const p = this.product,
      box = this.el.sw;
    this.variants = p.colors || [];
    box.innerHTML = "";
    if (this.variants.length < 2) {
      box.style.display = "none";
      return;
    }
    box.style.display = "flex";
    this.variants.forEach((v, i) => {
      const b = document.createElement("button");
      b.className = "dot";
      b.title = v.name || "";
      b.setAttribute("aria-label", v.name || "");
      b.setAttribute("aria-pressed", i === this.variant ? "true" : "false");
      b.style.background = v.color || "#33363c";
      b.addEventListener("click", () => this.setVariant(i));
      box.appendChild(b);
    });
  }

  renderMeta() {
    const p = this.product;
    if (!p) return;
    const v = this.variants?.[this.variant] || {};
    const name = `${p.brand ? p.brand + " · " : ""}${p.name}${v.name ? " · " + v.name : ""}`;
    this.$("pName").textContent = name;
    this.el.cta?.setAttribute("aria-label", `${t(this.lang, "addToCart")} — ${name}`);
    const price = p.price;
    this.$("pPrice").innerHTML = price
      ? `${new Intl.NumberFormat(this.lang === "fa" ? "fa-IR" : "en-US").format(price)}<small> ${esc(p.currency || t(this.lang, "toman"))}</small>`
      : esc((p.sizeEstimated ? "≈ " : "") + (p.size || ""));
    this.setFitLine();
    const mark = this.root.querySelector(".gateMark");
    if (mark && p.productImage) {
      const img = new Image();
      img.alt = p.modelCode || p.name;
      img.referrerPolicy = "no-referrer";
      img.onerror = () => { if (this.product === p) mark.textContent = img.alt; };
      mark.replaceChildren(img);
      img.src = p.productImage;
    } else if (mark) mark.innerHTML = ICONS[p.shape] || ICONS.square;
    const gp = this.$("gateProduct");
    if (gp) {
      gp.hidden = false;
      gp.innerHTML = `<b>${esc(p.name)}${v.name ? " · " + esc(v.name) : ""}</b>${
        p.size ? `<small>${esc((p.sizeEstimated ? "≈ " : "") + String(p.size))}</small>` : ""
      }`;
    }
    this.renderSpec();
  }

  /** یک خطِ حکمِ فیت: همیشه یک جمله، هیچ عددی روی صورت. */
  setFitLine() {
    const el = this.$("pFit");
    if (!el) return;
    const [key, state] = this.fitState || ["fitPending", "idle"];
    if (this.product?.sizeEstimated) {
      el.dataset.state = "idle";
      el.querySelector("em").textContent = this.cfg.lang === "fa"
        ? "سایز از روی عکس تخمین زده شده" : "Size estimated from photos";
      return;
    }
    el.dataset.state = state;
    el.querySelector("em").textContent = t(this.lang, key);
  }

  renderSpec() {
    const box = this.$("specGrid");
    if (!box || !this.spec) return;
    const cells = [
      [this.spec.lensW, t(this.lang, "lensWidth")],
      [this.spec.dbn, t(this.lang, "bridge")],
      [this.spec.templeLen, t(this.lang, "temple")],
      [Math.round(frameWidth(this.spec)), t(this.lang, "totalWidth")],
    ];
    box.innerHTML = cells
      .map(([v, k]) => `<div><b>${this.product?.sizeEstimated ? "≈ " : ""}${esc(String(v))}</b><span>${esc(k)}</span></div>`)
      .join("");
  }

  rebuildShadow() {
    if (!this.stage) return;
    this.stage.shadowPath = this.stage.shadowPath || [];
  }

  /* ─────────────────────────── اتصال موتور ──────────────────────── */
  /** تشخیص عمودی بودن صفحه برای انتخاب رزولوشن مناسب دوربین */
  portraitCamera() {
    if (typeof window === "undefined") return false;
    // استفاده از matchMedia دقیق‌تر است + fallback به ابعاد
    try {
      if (window.matchMedia && window.matchMedia("(orientation: portrait)").matches) return true;
    } catch {}
    return window.innerHeight > window.innerWidth * 1.05;
  }

  pickQuality() {
    const cfg = this.cfg;
    if (cfg.quality !== "auto") return cfg.quality;
    try {
      const cores = navigator.hardwareConcurrency || 2;
      const mem = navigator.deviceMemory || 4;
      const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
      const saveData = navigator.connection?.saveData;
      if (saveData) return "lite";
      if (cores > 4 && mem >= 4 && !isMobile) return "high";
      return "lite";
    } catch { return "lite"; }
  }

  /**
   * گرم‌کردن پیش از «شروع»: کتابخانهٔ MediaPipe + WASM + مدل (≈۱۳MB بار اول، بعداً از کش) در پس‌زمینه
   * بار می‌شود تا وقتی مشتری «شروع» را زد فقط اجازهٔ دوربین بماند. دوربین اینجا باز نمی‌شود (نیاز به کلیک کاربر).
   */
  prewarm() {
    if (this.prewarmP) return this.prewarmP;
    if (this.tracker?.landmarker) return Promise.resolve(this.tracker);
    const cfg = this.cfg;
    this.THREE = THREE;
    const base = cfg.baseURL || new URL(".", document.baseURI).href.replace(/\/$/, "");
    this.tracker = new FaceTracker({
      baseURL: base,
      assets: cfg.assets,
      pd: cfg.tracking.pd,
      autoPd: cfg.tracking.autoPd !== false,
      vertexDistance: cfg.tracking.vertexDistance,
      focalScale: cfg.tracking.focalScale,
      log: (k, m) => this.emit("log", { k, m }),
    });
    this.prewarmP = this.tracker
      .init((where, msg) => this.starting && this.busy(msg))
      .then(() => this.tracker)
      .catch((e) => {
        this.prewarmP = null; // در boot دوباره تلاش می‌شود
        throw e;
      });
    return this.prewarmP;
  }

  async boot() {
    if (this.tracker?.photoMode) return this.resumeCamera();
    if (this.booted) return;
    this.booted = true;
    this.starting = true;
    const cfg = this.cfg;
    this.state = "loading";
    this.setStatus("search", t(cfg.lang, "loading"));
    try {
      const initP = this.prewarmP || this.prewarm();
      initP.catch(() => {});
      this.quality = this.pickQuality();
      this.busy(t(cfg.lang, "cameraAsk"));
      this.el.stage.classList.toggle("lite", this.quality === "lite");
      // ساخت stage قبل از دوربین برای نمایش سریع‌تر
      this.stage?.dispose?.();
      this.stage = new Stage({
        canvas: this.el.gl,
        THREE: this.THREE,
        quality: this.quality,
        video: null,
        camera: null,
        vertexDistance: cfg.tracking.vertexDistance,
      });
      this.stage.onFrameError = (e) => this.hint(t(cfg.lang, "modelFailed") + " — " + (e?.message || ""), true);
      this.stage.setProduct(this.displayProduct(), { quality: this.quality });
      this.stage.setTryOnZoom(this.tryOnZoom || 1);

      // شروع دوربین با ماژول جدید - موازی با لود مدل
      const camOpts = { light: this.quality === "lite", portrait: this.portraitCamera(), facing: "user" };
      const camP = this.tracker.startCamera(camOpts).then((stream) => {
        // بعد از باز شدن دوربین، stage را به دوربین جدید وصل کن
        this.stage.updateVideoRef(this.tracker.camera);
        this.stage.setMirrored(this.tracker.camera.isMirrored);
        return stream;
      });

      await camP;
      if (this.cfg.mode === "overlay" && this.hidden) {
        this.tracker.stopCamera();
        this.booted = false;
        this.starting = false;
        this.state = "idle";
        return;
      }
      this.busy(t(cfg.lang, "loading"));
      await initP;
      if (this.cfg.mode === "overlay" && this.hidden) {
        this.tracker.stopCamera();
        this.booted = false;
        this.starting = false;
        this.state = "idle";
        return;
      }
      this.syncSize();
      // ResizeObserver برای کانتینر - دقیق‌تر از window resize
      this.setupResizeObserver();
      this.busy("");
      this.starting = false;
      this.el.gate.hidden = true;
      this.state = "live";
      this.setStatus("live", t(cfg.lang, "live"));
      this.loop();
      requestAnimationFrame(() => this.stage?.buildEnv());
      if (cfg.features.hairLayer && this.quality !== "lite") setTimeout(() => this.tracker?.initHair?.().catch(() => {}), 4000);
      this.emit("ready", { quality: this.quality, products: this.products.length, camera: { facing: this.tracker.camera.facing, torch: this.tracker.camera.torchSupported, zoom: this.tracker.camera.zoomSupported } });
    } catch (e) {
      this.booted = false;
      this.starting = false;
      this.tracker?.stopCamera?.();
      this.state = "error";
      this.setStatus("error", t(cfg.lang, "cameraBlocked"));
      this.showError(e);
      this.emit("error", { where: "boot", message: String(e?.message || e), name: e?.name, key: e._key || e?.key });
      throw e;
    }
  }

  setupResizeObserver() {
    if (this._resizeObs) return;
    this.onResize = this.onResize || (() => this.syncSize());
    window.addEventListener("resize", this.onResize);
    window.addEventListener("orientationchange", this.onResize);
    try {
      if (typeof ResizeObserver !== "undefined") {
        this._resizeObs = new ResizeObserver(() => this.syncSize());
        this._resizeObs.observe(this.el.stage);
      }
    } catch {}
    // دوربین جدید خودش resize را emit می‌کند
    if (this.tracker?.camera) {
      this.tracker.camera.on("resize", () => this.syncSize());
    }
  }

  syncSize() {
    if (this.tracker?.photoMode) return;
    const cam = this.tracker?.camera;
    const v = this.tracker?.video;
    const W = cam?.W || v?.videoWidth || 0;
    const H = cam?.H || v?.videoHeight || 0;
    if (!W || !H) return;
    // فقط اگر واقعا عوض شده، canvasها را resize کن (جلوگیری از flicker)
    for (const c of [this.el.cv, this.el.oc, this.el.sh, this.el.mesh]) {
      if (c.width !== W || c.height !== H) {
        c.width = W;
        c.height = H;
      }
    }
    this.stage?.resize(W, H);
    // mirror را همگام کن
    if (cam) this.stage?.setMirrored(cam.isMirrored);
  }

  busy(msg) {
    const box = this.$("gateBusy");
    if (!box) return;
    box.innerHTML = msg ? `<div class="spin"></div><p class="sub">${esc(msg)}</p>` : "";
  }

  showError(e) {
    const box = this.$("gateBody") || this.root.querySelector(".card2");
    if (!box) return;
    const key = /SecurityError/.test(e?.name || "")
      ? "needHttps"
      : /NotAllowed|Permission/.test(e?.name || "")
        ? "permDenied"
        : /NotFound|DevicesNotFound/.test(e?.name || "")
          ? "noCamera"
          : /NotReadable|TrackStart/.test(e?.name || "")
            ? "busy"
            : "genericError";
    const old = box.querySelector(".err");
    old && old.remove();
    const d = document.createElement("div");
    d.className = "err";
    d.innerHTML = `${esc(t(this.cfg.lang, key))}<code>${esc(String(e?.message || e || "").slice(0, 160))}</code>`;
    box.appendChild(d);
    const start = this.$("start");
    if (start) {
      start.textContent = t(this.cfg.lang, "retry");
      start.disabled = false;
    }
  }

  setStatus(state, text) {
    const s = this.el.status;
    if (!s) return;
    const show = state !== "live";
    if (s.dataset.state === state && s.dataset.text === String(text) && s.classList.contains("show") === show) return;
    s.dataset.state = state;
    s.dataset.text = String(text || "");
    s.querySelector("span").textContent = text || "";
    s.classList.toggle("show", show);
  }

  hint(text, force) {
    const now = performance.now();
    if (!force && now - (this._hintAt || 0) < 3400) return;
    this._hintAt = now;
    const h = this.el.hint;
    h.textContent = text;
    h.classList.add("show");
    clearTimeout(this._hintT);
    this._hintT = setTimeout(() => h.classList.remove("show"), 2600);
  }

  /* ─────────────────────────── حلقهٔ رندر ──────────────────────── */
  stopLoop() {
    try {
      const v = this.tracker?.camera?.video || this.tracker?.video;
      if (v && this.frameRequest && v.cancelVideoFrameCallback) {
        try { v.cancelVideoFrameCallback(this.frameRequest); } catch {}
      }
    } catch {}
    if (this.frameRequest !== undefined && this.frameRequest !== null) {
      try { cancelAnimationFrame(this.frameRequest); } catch {}
    }
    this.frameRequest = 0;
  }

  loop() {
    if (this.dead || this.state !== "live" || this.tracker?.photoMode) {
      this.frameRequest = 0;
      return;
    }
    // استفاده از requestVideoFrameCallback اگر دوربین پشتیبانی کند - دقیق‌تر و کم‌مصرف‌تر
    const schedule = () => {
      if (this.tracker?.camera?.video?.requestVideoFrameCallback) {
        this.frameRequest = this.tracker.camera.video.requestVideoFrameCallback(() => this.loop());
      } else {
        this.frameRequest = requestAnimationFrame(() => this.loop());
      }
    };
    // برای اولین فریم، مستقیم اجرا کن، بقیه را schedule
    if (!this._loopScheduled) {
      this._loopScheduled = true;
    } else {
      // این فراخوانی از طریق rVFC یا rAF آمده، ادامه بده
    }

    const tr = this.tracker,
      v = tr?.video;
    if (!v?.videoWidth) { schedule(); return; }
    const now = performance.now();
    this.frames = (this.frames || 0) + 1;

    if (now - (this.fpsT0 || (this.fpsT0 = now)) > 3600) {
      const fps = (this.frames * 1000) / (now - this.fpsT0);
      this.frames = 0;
      this.fpsT0 = now;
      if (fps < 21 && this.quality === "high") {
        this.quality = "lite";
        this.el.stage.classList.add("lite");
        this.stage.quality = "lite";
        this.stage.resize(this.stage.W, this.stage.H);
        this.stage.setProduct(this.displayProduct(), { quality: "lite" });
        this.tracker.segmenter?.close?.();
        this.tracker.segmenter = null;
        this.ctx.oc.clearRect(0, 0, this.el.oc.width, this.el.oc.height);
        this.cfg.features.hairLayer = false;
        this.hint(t(this.cfg.lang, "liteOn"), true);
      }
    }
    if (now - (this.lastDraw || 0) < 1000 / (this.quality === "lite" ? 24 : 30)) { schedule(); return; }
    this.lastDraw = now;

    this.syncSize();
    this.ctx.cv.drawImage(v, 0, 0, this.el.cv.width, this.el.cv.height);
    const pose = tr.process(now, now - (this.lastInfer || 0) > 240);
    if (pose) {
      if (this.$("scanFit")) this.$("scanFit").hidden = false;
      this.el.stage.classList.add("tracked");
      this.pose = pose;
      // Scan mode hides the glasses and occlusion canvases. Keep inference
      // and the mesh animation responsive by skipping the hidden WebGL pass.
      if (!this.faceScan.active) {
        if (now - (this.lastInfer || 0) > 700 && this.cfg.features.lightMatch) {
          this.lastInfer = now;
          this.stage.matchLight(this.el.cv);
        }
        this.stage.place(pose);
        this.ctx.sh.clearRect(0, 0, this.el.sh.width, this.el.sh.height);
        if (this.cfg.features.contactShadow) this.stage.drawContactShadow(this.ctx.sh, pose);
        this.stage.updateBackground(this.el.cv, this.el.sh);
        this.stage.render();
        // لایهٔ واقعی صورت بالای GL: در نیم‌رخ بینی لنز دورتر را می‌پوشاند و
        // ماسک موی cacheشده بدون وابستگی به نرخ segmentation دوباره ترکیب می‌شود.
        this.ctx.oc.clearRect(0, 0, this.el.oc.width, this.el.oc.height);
        this.stage.drawFaceOcclusion(this.ctx.oc, pose);
        if (this.cfg.features.hairLayer && this.hairCv?.width) this.stage.drawHairLayer(this.ctx.oc, this.hairCv);
      }
      if (!tr.missStreak && (!this.scanner.active || this.lastScanPose !== pose)) {
        this.lastScanPose = this.scanner.active ? pose : null;
        this.collect(pose);
      }
      if (!this.faceScan.active) this.maybeHint(pose);
    } else {
      this.clearScanFit();
      this.el.stage.classList.remove("tracked");
      this.pose = null;
      this.samples = [];
      this.stage.hide();
      this.stage.renderer.clear();
      this.ctx.sh.clearRect(0, 0, this.el.sh.width, this.el.sh.height);
      this.ctx.oc.clearRect(0, 0, this.el.oc.width, this.el.oc.height);
      this.setStatus("search", t(this.cfg.lang, "looking"));
    }
    if (pose) this.setStatus("live", t(this.cfg.lang, "live"));

    if (!this.faceScan.active && this.cfg.features.hairLayer && tr.segmenter && now - (this.lastSeg || 0) > (this.quality === "lite" ? 260 : 130)) {
      this.lastSeg = now;
      this.hairCv = this.hairCv || document.createElement("canvas");
      tr.segmentHair(this.hairCv);
    }
    if (this.cfg.features.faceScan) this.scan.draw(pose, this.scanProgress, !!this.scanQuality?.ok);
    // schedule next frame - use rVFC if available for better sync
    if (this.tracker?.camera?.video?.requestVideoFrameCallback) {
      this.frameRequest = this.tracker.camera.video.requestVideoFrameCallback(() => this.loop());
    } else {
      this.frameRequest = requestAnimationFrame(() => this.loop());
    }
  }

  maybeHint(pose) {
    const h = pose.quality?.hint;
    if (!h) return;
    const map = {
      closer: t(this.cfg.lang, "hintCloser"),
      frontal: t(this.cfg.lang, "hintFrontal"),
      level: t(this.cfg.lang, "hintLevel"),
      down: t(this.cfg.lang, "hintDown"),
    };
    this.hint(map[h] || "");
  }

  /** تجمیع نمونه‌ها برای فیت و شکل صورت */
  collect(pose) {
    this.samples = this.samples || [];
    if (!this.scanner.active) {
      this.samples.push({
        pd: pose.pdMm,
        faceW: pose.faceWmm,
        faceH: pose.faceHmm,
        nose: pose.noseWmm,
        frontal: pose.quality.frontal,
        t: performance.now(),
      });
      if (this.samples.length > 90) this.samples.shift();
      const fresh = this.samples.filter((s) => performance.now() - s.t < 6000);
      if (fresh.length > 8 || this.tracker?.photoMode) {
        const measurements = avg(fresh, ["pd", "faceW", "faceH", "nose"]);
        const rows = fitReport(
          this.product,
          { ...pose, pdMm: measurements.pd, faceWmm: measurements.faceW, faceHmm: measurements.faceH, noseWmm: measurements.nose },
          this.spec,
        );
        // ردیف‌های فیزیکِ نشستن (پل/مردمک/فاصلهٔ رأس) از خودِ مدلِ روی‌صورت
        const seatSelf = this.stage?.seat?.report;
        if (seatSelf) rows.push(...seatRows(seatSelf, this.cfg.lang));
        const statuses = rows.map((row) => row.status);
        const grade = statuses.every((status) => status === "good")
          ? "good"
          : statuses.includes("bad")
            ? "bad"
            : statuses.includes("warn")
              ? "warn"
              : "";
        const verdict = grade === "good" ? "verdictGood" : grade === "bad" ? "verdictOff" : grade === "warn" ? "verdictCheck" : "fitPending";
        const summary = grade === "good" ? t(this.cfg.lang, "fitGreat") : grade ? t(this.cfg.lang, "fitCheck") : t(this.cfg.lang, "fitOff");
        this.fitRows = rows;
        if (verdict !== this.fitState?.[0]) {
          this.fitState = [verdict, grade || "idle"];
          this.fitSummary = summary;
          this.setFitLine();
          this.emit("fit", { rows, ...measurements, summary, grade, product: this.product });
        }
      }
    } else {
      const res = this.faceScan.push(pose.landmarks, {
        W: this.tracker?.W || this.el.cv.width,
        H: this.tracker?.H || this.el.cv.height,
        irisDiaPx: pose.irisDiaPx,
        fit: pose.headFit,
        fps: this.scanFps || 30,
        t: performance.now(),
      });
      this.scanProgress = res?.progress || 0;
      this.scanQuality = res?.quality;
      this.renderScanProgress(res);
      if (res?.report) {
        this.endScan(true);
        this.faceShape = res.report;
        const { bridge, confidence } = res.report;
        this.stage.scanFit = confidence.bridge >= 70 && bridge >= 8 && bridge <= 32
          ? { bridge, lateral: res.report.lateral, confidence: { bridge: confidence.bridge } } : null;
        this.stage.place(pose);
        this.renderScanResult(res.report, pose);
        const note = document.createElement("p");
        note.className = "lead";
        const applied = this.stage.seat?.report?.scanBridge != null;
        note.textContent = this.cfg.lang === "fa"
          ? (applied ? "ارتفاع فریم با عرض تخمینی پل بینی تنظیم شد." : "تنظیم معمول فریم حفظ شد.")
          : (applied ? "Frame height adjusted using estimated bridge width." : "Standard frame placement retained.");
        this.$("shapeBox")?.prepend(note);
        this.emit("faceshape", res.report);
        this.emit("facescan", res.report);
      }
    }
  }

  /** نوارِ پیشرفتِ سه‌مرحله‌ای + دلیلِ رد شدنِ فریم (فارسی) */
  renderScanProgress(res) {
    if (!this.$("scanDock") || res?.stage === "done") return;
    const quality = res?.quality;
    const key = quality && !quality.ok ? "scanHint_" + (quality.reasons[0] || "noface") : "scanKeepStill";
    const pct = Math.min(99, Math.floor((res?.progress || 0) * 100));
    const signature = [res?.stage, key, pct].join(":");
    if (this._scanUiKey === signature) return;
    this._scanUiKey = signature;
    const step = { position:"scanStepPosition", still:"scanStepStill", measure:"scanStepMeasure" };
    this.$("scanLabel").textContent = t(this.lang, step[res?.stage] || step.position);
    this.$("scanPct").textContent = (pct / 100).toLocaleString(this.lang,{style:"percent"});
    this.$("scanMeter").value = res?.progress || 0;
    const hint = t(this.lang,key);
    if (this.$("scanHint").textContent !== hint) this.$("scanHint").textContent = hint;
  }

  drawScanMesh(canvas, mesh, yawDeg = 24) {
    if (!canvas || !mesh?.triangles) return;
    const dpr = Math.min(2, self.devicePixelRatio || 1);
    const w = canvas.clientWidth || 240,
      h = canvas.clientHeight || 200;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    const x = canvas.getContext("2d");
    x.scale(dpr, dpr);
    const a = (yawDeg * Math.PI) / 180;
    const ca = Math.cos(a),
      sa = Math.sin(a);
    const P = mesh.positions;
    // چرخش حول محور عمودی + کمی بالا
    const rx = (i) => P[i * 3] * ca + P[i * 3 + 2] * sa;
    const rz = (i) => -P[i * 3] * sa + P[i * 3 + 2] * ca;
    const ry = (i) => P[i * 3 + 1];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < P.length / 3; i++) {
      minX = Math.min(minX, rx(i)); maxX = Math.max(maxX, rx(i));
      minY = Math.min(minY, ry(i)); maxY = Math.max(maxY, ry(i));
      minZ = Math.min(minZ, rz(i)); maxZ = Math.max(maxZ, rz(i));
    }
    const s = Math.min((w - 24) / Math.max(1, maxX - minX), (h - 24) / Math.max(1, maxY - minY));
    const ox = w / 2 - ((minX + maxX) / 2) * s,
      oy = h / 2 + ((minY + maxY) / 2) * s;
    const px = (i) => ox + rx(i) * s;
    const py = (i) => oy - ry(i) * s;
    const I = mesh.indices;
    const order = [];
    for (let t = 0; t < I.length; t += 3)
      order.push([rz(I[t]) + rz(I[t + 1]) + rz(I[t + 2]), t]);
    order.sort((p1, p2) => p1[0] - p2[0]);
    const depth = maxZ - minZ || 1;
    for (const [, t] of order) {
      const A = I[t], B = I[t + 1], C = I[t + 2];
      const zAvg = (rz(A) + rz(B) + rz(C)) / 3;
      const k = 0.35 + 0.65 * (1 - (zAvg - minZ) / depth);
      x.beginPath();
      x.moveTo(px(A), py(A));
      x.lineTo(px(B), py(B));
      x.lineTo(px(C), py(C));
      x.closePath();
      x.fillStyle = `rgba(${Math.round(196 * k)},${Math.round(168 * k)},${Math.round(146 * k)},0.92)`;
      x.fill();
      x.strokeStyle = "rgba(20,26,32,0.5)";
      x.lineWidth = 0.4;
      x.stroke();
    }
  }

  /** گزارشِ نهایی: اندازه‌های حرفه‌ای + اندازهٔ پیشنهادی + مشِ سه‌بعدی */
  renderScanResult(report, pose) {
    const box = this.$("shapeBox");
    if (!box || !report) return;
    const L = (k) => t(this.cfg.lang, k);
    delete box.dataset.scanUi;
    const fa = (v, d = 1) => Number(v).toFixed(d).replace(/\d/g, (x) => "۰۱۲۳۴۵۶۷۸۹"[x]);
    const mm = (v) => `${fa(v)} mm`;
    const picks = scanPicks(this.products, report);
    const size = picks.find(p => {
      const match = scanMatch(p, report);
      return p.size && !match.mismatch && match.width != null;
    });
    const rows = [
      ["scanPdTotal", mm(report.pd)],
      ["scanPdMono", `${fa(report.pdMono.l)} / ${fa(report.pdMono.r)}`],
      ["scanBridge", mm(report.bridge)],
      ["scanTemple", mm(report.temple)],
      ["scanCheek", mm(report.cheek)],
      ["scanFrames", `${fa(report.frames, 0)} · ${fa(report.quality, 0)}٪`],
    ];
    box.innerHTML = `<div id="shapeAdvice"></div><div class="field">
        <label><span>${esc(L("scanTitle"))}</span><b>${fa(report.confidence.pd, 0)}٪</b></label>
        <table class="scanTable">${rows
          .map(([k, v]) => `<tr><td>${esc(L(k))}</td><td>${v}</td></tr>`)
          .join("")}</table>
        ${size ? `<p class="lead" style="margin:8px 0 0">${esc(L("scanSize"))} <bdi dir="ltr">${esc(size.size)}</bdi> · <bdi>${esc(size.name)}</bdi></p>` : ""}
      </div>
      <div class="field scanPreview"><canvas id="scanMesh" style="width:100%;height:190px"></canvas>
        <div class="rowbtns">
          <button class="btn small" id="scanGlb">${esc(L("scanDownload"))}</button>
          <button class="btn small" id="scanRetry">${esc(L("scanAgain"))}</button>
        </div>
      </div>`;
    const adviceBox = box.querySelector("#shapeAdvice");
    this.renderShapeResult(report, adviceBox, picks);
    const canvas = box.querySelector("#scanMesh");
    try {
      const head = headMeshFromLandmarks(pose.landmarks, {
        H: this.tracker?.H || this.el.cv.height,
        W: this.tracker?.W || this.el.cv.width,
        irisDiaPx: pose.irisDiaPx,
      });
      this.scanMesh = head.mesh;
      this.scanHead = head;
      this.drawScanMesh(canvas, head.mesh, 22);
    } catch {
      canvas?.remove();
    }
    box.querySelector("#scanRetry")?.addEventListener("click", () => this.runFaceScan());
    box.querySelector("#scanGlb")?.addEventListener("click", () => {
      if (!this.scanMesh) return this.hint(L("scanNoMesh"), true);
      const built = {
        spec: { finish: "matte-sand" },
        roles: {
          head: {
            name: "head",
            position: this.scanMesh.positions,
            normal: this.scanMesh.normals,
            uv: new Float32Array((this.scanMesh.positions.length / 3) * 2),
            index: this.scanMesh.indices,
            vertexCount: this.scanMesh.vertices,
          },
        },
      };
      const bytes = packGLB(built, { name: "face-scan", color: "#c4a892" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([bytes], { type: GLB_MIME }));
      a.download = `face-scan-${report.pd}mm.glb`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });

  }

  clearPicks() {
    this.recommended = [];
    this.picksOnly = false;
    const toggle = this.$("togglePicks");
    if (toggle) toggle.hidden = true;
    const details = this.$("scanDetails");
    if (details) details.textContent = this.cfg.lang === "fa" ? "مشاهدهٔ نتیجهٔ اسکن" : "View scan results";
    this.cards?.forEach(card => {
      card.hidden = false;
      card.style.order = "";
      card.classList.remove("rec");
    });
  }

  showPicks(only) {
    this.picksOnly = only;
    const toggle = this.$("togglePicks");
    const fa = this.cfg.lang === "fa";
    toggle.hidden = !this.recommended.length;
    toggle.textContent = only ? (fa ? "همهٔ فریم‌ها" : "All frames") : (fa ? "پیشنهادها" : "Picks");
    this.cards.forEach((card,i) => {
      const rank = this.recommended.indexOf(this.products[i].id);
      card.hidden = only && rank < 0;
      card.style.order = only ? String(rank) : "";
      card.classList.toggle("rec", rank >= 0);
    });
    this.el.rail.scrollLeft = 0;
    if (!only) this.cards[this.byIndex]?.scrollIntoView?.({block:"nearest",inline:"center"});
  }

  renderShapeResult(res, target, list = scanPicks(this.products, res)) {
    const info = SHAPE_COPY[res.shape];
    const box = target || this.$("shapeBox");
    if (!box || !info) return;
    const reason = product => {
      const match = scanMatch(product, res);
      const fa = this.cfg.lang === "fa";
      if (match.mismatch) return fa ? "سایز را بررسی کن" : "Check size";
      const cues = [];
      if (match.style || match.suggested) cues.push(fa ? "فرم صورت" : "Shape");
      if (match.width <= 6) cues.push(fa ? "پهنای فریم" : "Width");
      if (match.bridge <= 2) cues.push(fa ? "پل بینی" : "Bridge");
      if (match.decenter <= 3) cues.push(fa ? "فاصلهٔ مردمک‌ها" : "Pupil spacing");
      return cues.slice(0, 2).join(" · ") || (fa ? "برای مقایسه" : "Compare");
    };
    const label = info.label.split(" (")[0];
    this.$("scanDetails").textContent = this.cfg.lang === "fa"
      ? "پیشنهاد برای صورت " + label + " ‹" : "Picks for " + res.shape + " faces ›";
    this.recommended = list.map((p) => String(p.id));
    box.innerHTML = `<div class="field"><label><span>${esc(t(this.cfg.lang, "yourFace"))}: ${esc(info.label)}</span></label>
      <p class="lead" style="margin:6px 0 0">${esc(info.advice)}</p></div>
      <div class="rail" id="recRail">${list
        .map(
          (p) =>
            `<button class="card rec" type="button" data-pick="${esc(p.id)}"><bdi>${esc([p.brand,p.name].filter(Boolean).join(" · "))}</bdi><small>${esc(reason(p))}</small></button>`,
        )
        .join("")}</div>`;
    box.querySelectorAll("[data-pick]").forEach((b) => {
      b.addEventListener("click", () => {
        const i = this.products.findIndex((p) => String(p.id) === b.dataset.pick);
        if (i >= 0) this.select(i);
        this.openSheet(false);
      });
    });
    this.showPicks(true);

  }

  /* ─────────────────────────── تعامل ────────────────────────────── */
  bindUI() {
    const startBtn = this.$("start");
    startBtn.addEventListener("click", () => {
      startBtn.disabled = true;
      startBtn.textContent = t(this.cfg.lang, "starting");
      this.boot().catch(() => {});
    });
    // inline: با اولین نشانهٔ قصد (هاور/لمس/فوکوس روی کارت شروع) مدل در پس‌زمینه بار می‌شود
    const intent = () => this.prewarm()?.catch(() => {});
    for (const ev of ["pointerenter", "touchstart", "focusin"]) this.el.gate.addEventListener(ev, intent, { once: true, passive: true });
    this.$("photoStart")?.addEventListener("click", () => this.pickPhoto());
    this.$("camReturn")?.addEventListener("click", () => this.resumeCamera());
    this.$("addToCart")?.addEventListener("click", () => this.addToCart());
    this.$("close")?.addEventListener("click", () => this.close());
    this.$("togglePicks")?.addEventListener("click", () => this.showPicks(!this.picksOnly));
    this.$("scanDetails")?.addEventListener("click", () => {
      this.openSheet(true);
      this.el.sheet.scrollTop = 0;
      this.$("sheetClose").focus({preventScroll:true});
    });
    this.$("cancelScan")?.addEventListener("click", () => this.endScan(false));
    this.$("scanFit")?.addEventListener("click", () => {
      this.requestScan();
    });
    this.$("sheetClose")?.addEventListener("click", () => this.openSheet(false));
    // انتخابِ فریم با واگذاریِ رویداد (کارت‌ها از نو ساخته می‌شوند)
    this.el.rail.addEventListener("click", (e) => {
      const b = e.target.closest(".card");
      if (b && b.dataset.i !== undefined) this.select(+b.dataset.i);
    });
    this.el.rail.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" ? (this.dir === "rtl" ? -1 : 1) : e.key === "ArrowLeft" ? (this.dir === "rtl" ? 1 : -1) : 0;
      if (!d) return;
      e.preventDefault();
      const ids = this.picksOnly ? this.recommended : this.products.map(p => p.id);
      const current = this.products[e.target.closest(".card")?.dataset.i] || this.product;
      const pos = ids.indexOf(current?.id);
      const id = ids[Math.max(0,Math.min(ids.length-1,pos < 0 ? 0 : pos+d))];
      const index = this.products.findIndex(p => p.id === id);
      if (index >= 0) {
        this.select(index);
        this.cards[index].focus({preventScroll:true});
      }
    });
    this.onVisibilityChange = () => {
      if (document.hidden && this.state === "live") {
        this.clearScanFit();
        this.wasLive = true;
        this.state = "paused";
        this.stopLoop();
        this.tracker?.stopCamera();
      } else if (!document.hidden && this.wasLive && this.booted && !this.hidden) {
        this.wasLive = false;
        this.resume();
      }
    };
    this.onGlobalKeydown = (event) => {
      if (this.hidden || this.cfg.mode !== "overlay") return;
      const sheetOpen = this.el.sheet?.classList.contains("open");
      if (event.key === "Escape") {
        if (this.faceScan.active) this.endScan(false);
        else if (sheetOpen) this.openSheet(false);
        else this.close();
      }
      if (event.key !== "Tab") return;
      const scope = sheetOpen ? this.el.sheet : this.root;
      const nodes = [...scope.querySelectorAll("button, input, a[href], [tabindex='0']")]
        .filter(el => !el.disabled && el.getClientRects().length &&
          (!el.closest(".sheet") || sheetOpen) &&
          (this.el.gate.hidden || el.closest(".gate") || el.id === "close"));
      if (!nodes.length) return;
      const i = nodes.indexOf(this.root.activeElement);
      event.preventDefault();
      nodes[i < 0 ? 0 : (i + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length].focus();

    };
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    window.addEventListener("keydown", this.onGlobalKeydown);
    this.dir = this.getAttribute("dir") || "ltr";
  }

  action(name) {
    const L = (k) => t(this.cfg.lang, k);
    if (name === "snap") return this.snapshot();
    if (name === "cart") return this.addToCart();
    if (name === "scan") return this.requestScan();
    if (name === "camera") return this.resumeCamera();
    if (name === "photo") return this.pickPhoto();
    if (name === "fit") return this.openSheet();
    void L;
  }

  openSheet(force) {
    const s = this.el.sheet;
    if (!s) return false; // برگهٔ فیت فقط با features.fitSheet ساخته می‌شود
    const open = force !== undefined ? force : !s.classList.contains("open");
    s.classList.toggle("open", open);
    if (open) this.renderFitSheet();
    return open;
  }

  renderFitSheet() {
    const rows = this.fitRows || (this.pose && fitReport(this.product, this.pose, this.spec)) || [];
    const box = this.$("fitRows");
    box.innerHTML = rows.length
      ? rows
          .map(
            (r) => `<div class="fitrow"><b>${esc(r.label)}</b><span class="tag" data-status="${r.status}">${
              r.status === "good" ? t(this.cfg.lang, "good") : r.status === "warn" ? t(this.cfg.lang, "warn") : t(this.cfg.lang, "bad")
            }</span><span>${esc(r.value)} — ${esc(r.hint)}</span></div>`,
          )
          .join("")
      : `<div class="fitrow"><span>${esc(t(this.cfg.lang, "fitNeedCamera"))}</span></div>`;
    const pd = this.$("pdBox");
    if (this.cfg.features.pd && !pd.dataset.built) {
      pd.dataset.built = "1";
      pd.innerHTML = `<div class="field"><label for="pdIn">${esc(t(this.cfg.lang, "pdTitle"))}<b id="pdVal"></b></label>
        <input class="num" id="pdIn" type="number" inputmode="decimal" min="45" max="80" step="0.5">
        <label class="switch"><span>${esc(t(this.cfg.lang, "pdAuto"))}<small>${esc(t(this.cfg.lang, "pdAutoHint"))}</small></span>
        <input type="checkbox" id="pdAuto"><i></i></label></div>`;
      const inp = pd.querySelector("#pdIn"),
        auto = pd.querySelector("#pdAuto");
      const sync = () => {
        const v = this.tracker?.pdMm || this.cfg.tracking.pd;
        inp.value = String(v);
        pd.querySelector("#pdVal").textContent = v.toFixed(1) + " mm";
        auto.checked = !this.tracker || this.tracker.autoPd;
        inp.disabled = auto.checked;
      };
      inp.addEventListener("input", () => {
        const v = Math.max(45, Math.min(80, +inp.value || 63));
        if (this.tracker) {
          this.tracker.autoPd = false;
          this.tracker.pdMm = v;
          this.tracker.pdLocked = true;
        }
        this.cfg.tracking.pd = v;
        pd.querySelector("#pdVal").textContent = v.toFixed(1) + " mm";
        this.refreshPhotoFit();
        sync();
      });
      auto.addEventListener("change", () => {
        if (this.tracker) {
          this.tracker.autoPd = auto.checked;
          if (auto.checked) {
            this.tracker.pdSamples = [];
            this.tracker.pdLocked = false;
          }
        }
        this.refreshPhotoFit();
        sync();
      });
      this.pdSync = sync;
      sync();
    } else this.pdSync?.();
  }

  endScan(done) {
    clearTimeout(this.scanTimeout);
    if (!done) this.faceScan.cancel();
    this.scan.stop(done ? 380 : 100);
    this.el.wrap.classList.remove("measuring");
    this.$("scanDock").hidden = true;
    this.$("scanDetails").hidden = !done;
    this.$("scanFit").focus({preventScroll:true});
  }

  clearScanFit() {
    if (this.stage) this.stage.scanFit = null;
    this.lastScanPose = null;
    if (!this.$("scanFit")) return;
    if (this.recommended?.length) this.clearPicks();
    if (this.faceScan?.active) this.endScan(false);
    this.$("scanFit").hidden = true;
    this.$("scanDetails").hidden = true;
    if (this.faceScan.done || this.faceShape) {
      this.faceScan.reset();
      this.faceShape = this.scanMesh = null;
      this.$("shapeBox").replaceChildren();
      this.openSheet(false);
    }
  }

  requestScan() {
    if (this.state !== "photo") return this.runFaceScan();
    if (!this.cfg.features.faceScan || !this.pose || this.faceScan.active) return;
    // A single photo can suggest styles but cannot verify repeatability.
    const { landmarks, irisDiaPx } = this.pose;
    const ctx = { W: this.el.cv.width, H: this.el.cv.height, irisDiaPx, fit: this.pose.headFit };
    const q = frameQuality(landmarks, ctx);
    if (!q.ok) return this.hint(t(this.lang, "scanHint_" + q.reasons[0]), true);
    const m = measureFrame(landmarks, ctx);
    const ratios = { length: m.height / m.cheek, forehead: m.forehead / m.cheek, jaw: m.jaw / m.cheek };
    this.faceShape = { shape: classifyShape(ratios), ratios, frames: 1, metricSource: "photo" };
    this.openSheet(false);
    const box = this.$("shapeBox");
    this.renderShapeResult(this.faceShape, box);
    const note = document.createElement("p");
    note.className = "lead";
    note.textContent = this.cfg.lang === "fa"
      ? "پیشنهادها از روی فرم صورت در عکس هستند. برای بررسی اندازه، با دوربین اسکن کن."
      : "Photo picks use face shape. Scan with the camera to check sizing.";
    box.prepend(note);
    this.$("scanDetails").hidden = false;
    this.emit("faceshape", this.faceShape);
  }

  runFaceScan() {
    if (!this.cfg.features.faceScan || this.faceScan.active) return;
    if (!this.pose) return this.hint(t(this.cfg.lang, "needCamera"), true);
    this.openSheet(false);
    this.clearPicks();
    this.faceShape = this.scanMesh = null;
    this.$("shapeBox").replaceChildren();
    this.stage.scanFit = null;
    this.faceScan.start(performance.now());
    this.scan.start();
    this.scanProgress = 0;
    this.scanQuality = null;
    this._scanUiKey = "";
    this.el.wrap.classList.add("measuring");
    this.el.wrap.style.setProperty("--scan-space", this.el.wrap.querySelector(".shelf").offsetHeight + "px");
    this.$("scanDetails").hidden = true;
    this.$("scanDock").hidden = false;
    this.$("cancelScan").focus({preventScroll:true});
    this.renderScanProgress({stage:"position",progress:0});
    this.scanTimeout = setTimeout(() => {
      this.endScan(false);
      this.hint(t(this.lang,"scanFail"),true);
    }, 24000);
  }

  /* ─────────────────────────── عکس و خرید ───────────────────────── */
  async snapshot() {
    const v = this.tracker?.video;
    if (!this.pose || (!this.tracker?.photoMode && !v?.videoWidth)) return this.hint(t(this.cfg.lang, "needCamera"), true);
    const W = this.el.cv.width,
      H = this.el.cv.height;
    const out = document.createElement("canvas");
    out.width = W;
    out.height = H;
    const x = out.getContext("2d");
    x.fillStyle = "#05070a";
    x.fillRect(0, 0, W, H);
    for (const src of [this.el.cv, this.el.sh, this.el.gl, this.el.oc]) {
      x.save();
      if (!this.tracker?.photoMode && this.tracker?.camera?.isMirrored !== false) {
        x.translate(W, 0);
        x.scale(-1, 1);
      }
      x.drawImage(src, 0, 0, W, H);
      x.restore();
    }
    const name = this.product?.name || "";
    if (this.cfg.watermark) {
      x.font = `600 ${Math.round(H * 0.022)}px ${getComputedStyle(this).fontFamily || "sans-serif"}`;
      x.textAlign = "right";
      x.shadowColor = "rgba(0,0,0,.75)";
      x.shadowBlur = 10;
      x.fillStyle = "#fff";
      x.fillText(`${this.cfg.brand.name || ""}${name ? " · " + name : ""}`, W - H * 0.03, H - H * 0.035);
    }
    const blob = await new Promise((r) => out.toBlob(r, "image/jpeg", 0.92));
    const file = new File([blob], "tryon.jpg", { type: "image/jpeg" });
    this.emit("snapshot", { blob, file, product: this.product });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `${this.cfg.brand.name} — ${name}` });
        return;
      }
    } catch (e) {
      /* کاربر لغو کرد */
    }
    const a = document.createElement("a");
    a.download = "tryon.jpg";
    a.href = URL.createObjectURL(blob);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  async pickPhoto() {
    if (this.starting || this.loadingPhoto) return;
    const inp = document.createElement("input");
    inp.type = "file";
    inp.accept = "image/*";
    inp.onchange = async () => {
      const file = inp.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      const img = new Image();
      try {
        img.src = url;
        await img.decode();
        await this.loadPhoto(img);
      } catch (error) {
        this.hint(t(this.cfg.lang, "genericError"), true);
        this.emit("error", { where: "photo", message: String(error.message || error) });
      } finally {
        URL.revokeObjectURL(url);
      }
    };
    inp.click();
  }

  async loadPhoto(img) {
    if (this.loadingPhoto || this.starting) return false;
    this.loadingPhoto = true;
    const wasLive = this.state === "live";
    this.stopLoop(); // no detectForVideo while MediaPipe temporarily uses IMAGE
    this.busy(t(this.cfg.lang, "loading"));
    try {
      await (this.prewarmP || this.prewarm());
      const r = await this.tracker.processImage(img);
      if (!r) {
        this.hint(t(this.cfg.lang, "noFaceInPhoto"), true);
        return false;
      }
      if (this.dead) return false;
      this.tracker.stopCamera();
      this.THREE = this.THREE || THREE;
      this.quality ||= this.pickQuality();
      this.stage ||= new Stage({
        canvas: this.el.gl, THREE: this.THREE, quality: this.quality || "high",
        vertexDistance: this.cfg.tracking.vertexDistance,
      });
      for (const c of [this.el.cv, this.el.oc, this.el.sh, this.el.mesh]) {
        c.width = r.canvas.width;
        c.height = r.canvas.height;
        c.getContext("2d").clearRect(0, 0, c.width, c.height);
      }
      // Use the SAME resized image on which landmarks were detected, not the
      // original image drawn at 1:1 (which used to crop large uploads).
      this.ctx.cv.drawImage(r.canvas, 0, 0);
      this.el.stage.style.setProperty("--vt-mirror", "1");
      this.clearScanFit();
      this.el.stage.classList.add("photo-mode");
      this.pose = r.pose;
      this.state = "photo";
      if (this.$("scanFit")) this.$("scanFit").hidden = false;
      this.booted = true;
      this.stage.resize(r.canvas.width, r.canvas.height);
      this.stage.buildEnv();
      if (this.cfg.features.lightMatch) this.stage.matchLight(this.el.cv);
      this.stage.onFrame = () => { if (this.product?.glb) this.renderPhoto(); };
      this.stage.onTexture = () => this.renderPhoto();
      this.stage.onFrameError = e => this.hint(t(this.cfg.lang, "modelFailed") + " — " + e.message, true);
      this.stage.setProduct(this.displayProduct());
      this.renderPhoto();
      this.el.gate.hidden = true;
      this.setStatus("live", t(this.cfg.lang, "photoOk"));
      this.hint(t(this.cfg.lang, "photoOk"), true);
      this.showCameraReturn(true);
      return true;
    } finally {
      this.loadingPhoto = false;
      this.busy("");
      if (wasLive && !this.tracker?.photoMode && !this.dead && !this.hidden) this.loop();
    }
  }

  refreshPhotoFit() {
    const tr = this.tracker;
    if (!tr?.photoMode || !tr.imageResult) return;
    tr.resetTracking();
    this.pose = tr.solve(tr.imageResult, performance.now());
    this.renderPhoto();
  }

  renderPhoto() {
    if (!this.tracker?.photoMode || !this.pose || !this.stage) return;
    this.stage.place(this.pose);
    this.ctx.sh.clearRect(0, 0, this.el.sh.width, this.el.sh.height);
    if (this.cfg.features.contactShadow) this.stage.drawContactShadow(this.ctx.sh, this.pose);
    this.stage.updateBackground(this.el.cv, this.el.sh);
    this.stage.render();
    this.ctx.oc.clearRect(0, 0, this.el.oc.width, this.el.oc.height);
    this.stage.drawFaceOcclusion(this.ctx.oc, this.pose, this.el.cv);
    this.samples = [];
    this.collect(this.pose);
    if (this.el.sheet?.classList.contains("open")) this.renderFitSheet();
  }

  showCameraReturn(show) {
    const b = this.el.camReturn;
    if (b) b.hidden = !show;
  }

  async resumeCamera() {
    await this.resume(true);
  }

  addToCart() {
    const p = { ...this.product, ...(this.variants?.[this.variant] || {}) };
    const item = {
      id: p.id,
      sku: p.sku || p.id,
      name: this.product.name || p.name,
      color: this.variants?.[this.variant]?.name,
      price: p.price,
      size: p.size,
      url: p.url,
      variant: this.variants?.[this.variant],
    };
    this.emit("cart", item);
    const mode = this.cfg.cart.mode;
    if (mode === "whatsapp" && this.cfg.brand.whatsapp) {
      const txt = t(this.cfg.lang, "waText", {
        name: this.product.name || p.name,
        color: item.color ? ` ${t(this.cfg.lang, "inColor")} ${item.color}` : "",
        price: p.price ? ` ${p.price ? new Intl.NumberFormat(this.lang === "fa" ? "fa-IR" : "en-US").format(p.price) : ""} ${p.currency || t(this.cfg.lang, "toman")}` : "",
      });
      open(`https://wa.me/${this.cfg.brand.whatsapp}?text=${encodeURIComponent(txt)}`, "_blank");
    } else if (mode === "link" && p.url && typeof window !== "undefined") window.location.href = p.url;
    else if (this.cfg.cart.add) this.cfg.cart.add(item);
    else this.toast(t(this.cfg.lang, "cartAdded", { name: item.name }));
  }

  toast(msg) {
    const d = document.createElement("div");
    d.className = "vt-toast";
    d.textContent = msg;
    this.el.stage.appendChild(d);
    setTimeout(() => d.remove(), 2600);
  }

  /* ─────────────────────────── API ──────────────────────────────── */
  open() {
    if (this.cfg.mode !== "overlay") return;
    if (this.hidden) {
      this.returnFocus = document.activeElement;
      const style = document.documentElement.style;
      this.savedOverflow = { value: style.getPropertyValue("overflow"), priority: style.getPropertyPriority("overflow") };
    }
    this.hidden = false;
    document.documentElement.style.setProperty("overflow", "hidden", "important");
    this.el.gate.hidden = this.booted;
    if (!this.booted) {
      this.$("start").focus?.();
      this.prewarm()?.catch(() => {}); // بارگذاری موتور در پس‌زمینه؛ دوربین فقط بعد از اجازهٔ کاربر
    } else if (this.state === "paused") this.resume();
  }
  async resume(camera = false) {
    if (this.tracker?.photoMode && !camera) {
      this.state = "photo";
      this.el.gate.hidden = true;
      this.renderPhoto();
      return;
    }
    try {
      if (!this.tracker) throw new Error("موتور دوربین آماده نیست؛ دکمهٔ شروع را دوباره بزنید.");
      if (!this.tracker.stream) {
        await this.tracker.startCamera({ light: this.quality === "lite", portrait: this.portraitCamera() });
        this.stage.updateVideoRef(this.tracker.camera);
        this.stage.setMirrored(this.tracker.camera.isMirrored);
      }
      this.tracker.photoMode = false;
      this.el.stage.classList.remove("photo-mode");
      // mirror را از دوربین بگیر، نه حذف
      if (this.tracker.camera) {
        this.el.stage.style.setProperty("--vt-mirror", this.tracker.camera.isMirrored ? "-1" : "1");
        this.stage.setMirrored(this.tracker.camera.isMirrored);
      } else {
        this.el.stage.style.removeProperty("--vt-mirror");
      }
      this.showCameraReturn(false);
      this.stage.opts.video = this.tracker.video;
      this.syncSize();
      this.state = "live";
      this.wasLive = false;
      this.el.gate.hidden = true;
      this.setStatus("live", t(this.cfg.lang, "live"));
      this._loopScheduled = false;
      this.loop();
    } catch (error) {
      this.state = "error";
      this.booted = false;
      this.stopLoop();
      this.tracker?.stopCamera?.();
      this.el.gate.hidden = false;
      this.setStatus("error", t(this.cfg.lang, "cameraBlocked"));
      this.showError(error);
      this.emit("error", { where: "resume", message: String(error?.message || error), name: error?.name, key: error._key });
    }
  }
  close() {
    this.hidden = true;
    this.wasLive = false;
    this._loopScheduled = false;
    this.clearScanFit();
    const wasStarting = this.starting;
    this.starting = false;
    if (wasStarting) {
      this.booted = false;
      this.busy("");
      const start = this.$("start");
      if (start) {
        start.disabled = false;
        start.textContent = t(this.cfg.lang, "start");
      }
    }
    this.state = this.booted ? "paused" : "idle";
    this.stopLoop();
    this.tracker?.stopCamera?.();
    const style = document.documentElement.style;
    if (this.savedOverflow) {
      const { value, priority } = this.savedOverflow;
      value ? style.setProperty("overflow", value, priority) : style.removeProperty("overflow");
      this.savedOverflow = null;
    }
    if (this.returnFocus?.isConnected) this.returnFocus.focus?.({ preventScroll: true });
    this.returnFocus = null;
  }
  setProducts(list) {
    this.cfg.products = list;
    return this.loadProducts();
  }
  selectProduct(id) {
    const key = String(id ?? "").trim();
    if (!key) return false;
    // نگه‌داشتن SKU تا وقتی products.json / API هنوز در حال بارگذاری است.
    this.cfg.sku = key;
    this.pendingProductId = key;
    if (!this.productsLoaded) return true;
    const index = this.products?.findIndex((product) => this.matchesProduct(product, key)) ?? -1;
    if (index < 0) return false;
    this.pendingProductId = null;
    this.select(index);
    const variantIndex = this.products[index].colors?.findIndex((color) => String(color.sku || "") === key) ?? -1;
    if (variantIndex >= 0) this.setVariant(variantIndex);
    return true;
  }
  emit(name, detail) {
    this.dispatchEvent(new CustomEvent("tryon:" + name, { detail, bubbles: true, composed: true }));
    (this.listeners.get(name) || []).forEach((f) => f(detail));
  }
  on(name, fn) {
    if (!this.listeners.has(name)) this.listeners.set(name, []);
    this.listeners.get(name).push(fn);
    return () => this.off(name, fn);
  }
  off(name, fn) {
    const a = this.listeners.get(name) || [];
    this.listeners.set(name, a.filter((f) => f !== fn));
  }
  disconnectedCallback() {
    if (this.destroyed) return;
    this.destroyed = true;
    clearTimeout(this.scanTimeout);
    this.dead = true;
    this.stopLoop();
    this._resizeObs?.disconnect?.();
    this.onResize && window.removeEventListener("resize", this.onResize);
    window.removeEventListener("orientationchange", this.onResize);
    this.onVisibilityChange && document.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.onGlobalKeydown && window.removeEventListener("keydown", this.onGlobalKeydown);
    this.mountListener && this.mountBtn?.removeEventListener("click", this.mountListener);
    if (this.savedOverflow) {
      const { value, priority } = this.savedOverflow;
      value
        ? document.documentElement.style.setProperty("overflow", value, priority)
        : document.documentElement.style.removeProperty("overflow");
      this.savedOverflow = null;
    }
    this.tracker?.dispose();
    this.stage?.dispose();
  }
}

/* ── ابزارها ── */
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function lighten(hex, amt) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return hex;
  let v = m[1];
  if (v.length === 3) v = v.split("").map((c) => c + c).join("");
  const n = parseInt(v, 16);
  const r = Math.round(((n >> 16) & 255) + (255 - ((n >> 16) & 255)) * amt);
  const g = Math.round(((n >> 8) & 255) + (255 - ((n >> 8) & 255)) * amt);
  const b = Math.round((n & 255) + (255 - (n & 255)) * amt);
  return `rgb(${r},${g},${b})`;
}
function avg(list, keys) {
  const out = {};
  for (const k of keys) out[k] = list.reduce((s, i) => s + (i[k] || 0), 0) / (list.length || 1);
  return out;
}
/** #f=AR-101 / #f=3 / ?f=3 — همان قالبی که نسخهٔ قدیمی استفاده می‌کرد */
function deepLinkId() {
  try {
    if (typeof location === "undefined") return null;
    const h = (location.hash || "").match(/[#&]f=([\w.:-]+)/);
    if (h) return h[1];
    const q = new URLSearchParams(location.search || "").get("f");
    return q && /^[\w.:-]+$/.test(q) ? q : null;
  } catch (e) {
    return null;
  }
}

function structuredCloneSafe(o) {
  if (typeof structuredClone === "function") {
    try {
      return structuredClone(o);
    } catch (e) {}
  }
  return JSON.parse(JSON.stringify(o));
}
function deepMerge(a, b) {
  for (const k in b) {
    const v = b[k];
    if (v === undefined) continue;
    const isPlain = v !== null && typeof v === "object" && !Array.isArray(v) && (v.constructor === Object || Object.getPrototypeOf(v) === null);
    if (isPlain && a[k] && typeof a[k] === "object" && !Array.isArray(a[k])) deepMerge(a[k], v);
    else a[k] = Array.isArray(v) ? v.slice() : v;
  }
  return a;
}

if (typeof customElements !== "undefined" && !customElements.get("virtual-tryon"))
  customElements.define("virtual-tryon", VirtualTryOn);
export { VirtualTryOn as TryOnElement };
