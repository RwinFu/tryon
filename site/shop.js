/* تعاملات فروشگاه نمونه: کاتالوگ، فیلتر، دکمه‌های پرو و نمایش اندازه‌گیری زنده */
const grid = document.getElementById("grid");
const searchInput = document.getElementById("productSearch");
const filters = document.getElementById("frameFilters");
const countLabel = document.getElementById("productCount");
const number = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
let catalog = [];
let activeMaterial = "all";
let activeBrand = "all";

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function safeColor(value) {
  const color = String(value || "").trim();
  return /^#[0-9a-f]{3,8}$/i.test(color) ? color : "#353a3c";
}

function safeExternalURL(value) {
  try {
    const url = new URL(String(value || ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
  } catch {
    return "";
  }
}

function materialLabel(product) {
  const composition = String(product?.composition || "").trim();
  if (composition) return escapeHTML(composition);
  return ({ acetate: "استات", metal: "فلزی", titanium: "تیتانیوم" })[product?.material] || "فریم";
}

function normalize(value) {
  return String(value || "").trim().toLowerCase().replace(/[۰-۹٠-٩]/g, c => String(c.charCodeAt(0) & 15))
    .replace(/ي/g,"ی").replace(/ك/g,"ک").replace(/[\s-]+/g,"");
}
const reset = document.getElementById("resetFilters");
reset?.addEventListener("click", () => {
  searchInput.value = "";
  activeBrand = activeMaterial = "all";
  for (const button of document.querySelectorAll(".filter,.brandFilter")) {
    const all = (button.dataset.brand || button.dataset.material) === "all";
    button.classList.toggle("is-active", all);
    button.setAttribute("aria-pressed", String(all));
  }
  applyFilters();
  searchInput.focus({preventScroll:true});
});
function renderCards(items) {
  if (!grid) return;
  grid.setAttribute("aria-busy", "false");
  if (!items.length) {
    grid.innerHTML = '<div class="catalogMessage">برای این جست‌وجو فریمی پیدا نشد. فیلترها را پاک کن یا عبارت دیگری بنویس.</div>';
    return;
  }

  grid.innerHTML = items
    .map((product, index) => {
      const id = String(product.id || product.sku || `frame-${index + 1}`);
      const sku = String(product.sku || product.id || id);
      const colors = Array.isArray(product.colors) ? product.colors.slice(0, 4) : [];
      const swatches = colors
        .map((color) => `<i style="background:${safeColor(color.color)}" title="${escapeHTML(color.name || "رنگ فریم")}" aria-hidden="true"></i>`)
        .join("");
      const size = String(product.size || "").replace(/[^0-9□×\-. ]/g, "");
      const escapedName = escapeHTML(product.name || id);
      const brand = String(product.brand || "آروین");
      const modelCode = escapeHTML(product.modelCode || product.sku || id);
      const source = safeExternalURL(product.sourceUrl || product.url);
      const sourceName = escapeHTML(product.sourceName || (product.sourceType === "retailer" ? "فروشنده" : "سازنده"));
      const sourceLink = source
        ? `<a class="sourceLink" href="${escapeHTML(source)}" target="_blank" rel="noopener noreferrer">مشاهده در ${sourceName}<span aria-hidden="true"> ↗</span></a>`
        : `<span class="sourceLink sourceMissing">${product.sourceType === "user-reference" ? "طراحی از روی تصاویر ارسالی" : "منبع ثبت نشده"}</span>`;
      const heightNote = product.sizeEstimated ? "سایز تخمینی" : product.lensHSource === "manufacturer" ? "ارتفاع از سازنده" : product.lensHSource === "retailer" ? "ارتفاع از فروشنده" : "ارتفاع عدسی تخمینی";
      const previewNote = product.modelAssetStatus === "photo-contour" ? "پیش‌نمایش از روی عکس محصول" : "پیش‌نمایش تقریبی";
      return `<article class="pcard" data-material="${escapeHTML(product.material || "")}" data-brand="${escapeHTML(brand)}" style="--frame-color:${safeColor(colors[0]?.color)}">
        <div class="pcardTop"><span class="brandName">${escapeHTML(brand)}</span><span class="material">${materialLabel(product)}</span></div>
        <div class="shot">${safeExternalURL(product.productImage) ? `<img loading="lazy" decoding="async" referrerpolicy="no-referrer" src="${escapeHTML(product.productImage)}" alt="${escapedName}">` : modelCode}<span class="frameMark" aria-hidden="true">${escapeHTML(sku)}</span></div>
        <h3 dir="auto">${escapedName}</h3>
        <div class="modelLine" dir="ltr">${modelCode}</div>
        <div class="pcardMeta"><span class="size">${escapeHTML(size || "سایز ثبت نشده")}</span><span class="heightNote">${heightNote}</span></div>
        <div class="sourceMeta">${sourceLink}<span class="assetNote">${previewNote}</span></div>
        <div class="productFoot">
          ${swatches ? `<span class="swatches" aria-label="${colors.length} رنگ مرجع">${swatches}</span>` : ""}
          <button class="tryon-btn" type="button" data-tryon-open data-tryon-sku="${escapeHTML(sku)}" aria-label="پرو مجازی ${escapedName}">پرو مجازی</button>
        </div>
      </article>`;
    })
    .join("");
  for (const img of grid.querySelectorAll(".shot img")) {
    img.onerror = () => { img.replaceWith("عکس در دسترس نیست"); };
  }
}

function applyFilters() {
  const query = normalize(searchInput?.value);
  reset.hidden = !query && activeMaterial === "all" && activeBrand === "all";
  const filtered = catalog.filter((product) => {
    const materialOK = activeMaterial === "all" || product.material === activeMaterial;
    const brandOK = activeBrand === "all" || product.brand === activeBrand;
    const haystack = `${product.name || ""} ${product.id || ""} ${product.sku || ""} ${product.modelCode || ""}`.toLocaleLowerCase("fa-IR");
    return materialOK && brandOK && (!query || normalize(haystack).includes(query) || normalize(product.brand).includes(query));
  });
  renderCards(filtered);
  if (countLabel) countLabel.textContent = `${number.format(filtered.length)} از ${number.format(catalog.length)} فریم`;
}

async function loadCatalog() {
  if (!grid) return;
  try {
    const scriptURL = document.currentScript?.src || new URL("./site/shop.js", location.href).href;
    const catalogURL = new URL("../products.json", scriptURL);
    const response = await fetch(catalogURL, { headers: { accept: "application/json" }, credentials: "same-origin" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const products = Array.isArray(data) ? data : data.products || data.items;
    if (!Array.isArray(products) || !products.length) throw new Error("کاتالوگ خالی است");
    catalog = products.map(p => p.productImage?.startsWith("assets/")
      ? {...p, productImage:new URL(p.productImage,catalogURL).href} : p);
    document.querySelector(".asideNumber").textContent = number.format(products.length);
    applyFilters();
  } catch (error) {
    grid.setAttribute("aria-busy", "false");
    grid.innerHTML = '<div class="catalogMessage error">کاتالوگ بارگذاری نشد. آدرس products.json را بررسی و صفحه را دوباره بارگیری کن.</div>';
    if (countLabel) countLabel.textContent = "خطا در کاتالوگ";
    console.error("[TryOn demo] catalog:", error);
  }
}

searchInput?.addEventListener("input", applyFilters);
const brandFilters = document.getElementById("brandFilters");
brandFilters?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-brand]");
  if (!button) return;
  activeBrand = button.dataset.brand || "all";
  brandFilters.querySelectorAll("[data-brand]").forEach((filter) => {
    const selected = filter === button;
    filter.classList.toggle("is-active", selected);
    filter.setAttribute("aria-pressed", String(selected));
  });
  applyFilters();
});
filters?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-material], [data-brand]");
  if (!button) return;
  if (button.hasAttribute("data-brand")) activeBrand = button.dataset.brand || "all";
  else activeMaterial = button.dataset.material || "all";
  filters.querySelectorAll("[data-material], [data-brand]").forEach((filter) => {
    const selected = filter === button;
    filter.classList.toggle("is-active", selected);
    filter.setAttribute("aria-pressed", String(selected));
  });
  applyFilters();
});

// اندازه‌های محلیِ دریافتی از افزونه؛ با — شروع می‌شود و فقط بعد از پرو پر می‌شود.
document.addEventListener("tryon:fit", (event) => {
  const data = event.detail || {};
  const setMeasurement = (id, value) => {
    const element = document.getElementById(id);
    if (!element?.firstChild) return;
    const numeric = Number(value);
    element.firstChild.textContent = Number.isFinite(numeric) && numeric > 0 ? number.format(numeric) : "—";
  };
  setMeasurement("mPd", data.pd);
  setMeasurement("mFace", data.faceW);
  setMeasurement("mBridge", data.nose);
  setMeasurement("mHeight", data.faceH);

  const statuses = (data.rows || []).map((row) => row.status);
  const status = document.getElementById("fitStatus");
  const message = document.getElementById("fitMessage");
  if (!status || !message || !statuses.length) return;
  if (statuses.every((value) => value === "good")) {
    status.textContent = "مناسب";
    status.className = "chip";
    message.textContent = "اندازه‌های این فریم با صورتت هم‌خوانی خوبی دارد. برای تصمیم نهایی، فریم را حضوری هم امتحان کن.";
  } else if (statuses.includes("bad")) {
    status.textContent = "نیاز به بررسی";
    status.className = "chip bad";
    message.textContent = "یک یا چند اندازه با صورتت فاصله دارد؛ جزئیات را در برگهٔ فیت داخل پرو ببین.";
  } else {
    status.textContent = "بررسی فیت";
    status.className = "chip warn";
    message.textContent = "یک اندازه نیاز به توجه دارد؛ جزئیات بیشتر در برگهٔ فیت داخل پرو نمایش داده می‌شود.";
  }
});

// منوی کوچک موبایل: قابل استفاده با لمس، صفحه‌کلید و کلیک بیرون.
const menuToggle = document.getElementById("menuToggle");
const primaryNav = document.getElementById("primaryNav");
function closeMenu() {
  if (!menuToggle || !primaryNav) return;
  menuToggle.setAttribute("aria-expanded", "false");
  primaryNav.classList.remove("is-open");
}
menuToggle?.addEventListener("click", () => {
  const open = menuToggle.getAttribute("aria-expanded") !== "true";
  menuToggle.setAttribute("aria-expanded", String(open));
  primaryNav?.classList.toggle("is-open", open);
});
primaryNav?.addEventListener("click", (event) => {
  if (event.target.closest("a")) closeMenu();
});
document.addEventListener("click", (event) => {
  if (primaryNav?.classList.contains("is-open") && !primaryNav.contains(event.target) && !menuToggle?.contains(event.target)) closeMenu();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeMenu();
});
window.addEventListener("resize", () => {
  if (window.innerWidth > 760) closeMenu();
}, { passive: true });

void loadCatalog();

// Demo basket. Keep only the selected product identifiers and display labels in this tab.
const bag = document.getElementById("bag");
const bagRows = document.getElementById("bagRows");
let selections = [];
try {
  const saved = JSON.parse(sessionStorage.getItem("arvin.bag") || "[]");
  if (Array.isArray(saved)) selections = saved.filter(item => item?.sku && item?.name);
} catch { /* Private browsing can disable storage. */ }
function showSelections() {
  document.getElementById("bagCount").textContent = number.format(selections.length);
  bagRows.replaceChildren();
  if (!selections.length) bagRows.textContent = "سبد خالی است.";
  for (const [index, item] of selections.entries()) {
    const row = document.createElement("div");
    const text = document.createElement("bdi");
    text.textContent = [item.name, item.color, item.size].filter(Boolean).join(" · ");
    const remove = document.createElement("button");
    remove.textContent = "حذف";
    remove.setAttribute("aria-label","حذف " + item.name);
    remove.onclick = () => {
      selections.splice(index, 1);
      saveSelections();
      (bagRows.querySelector("button") || bag.querySelector("button")).focus();
    };
    row.append(text,remove);
    bagRows.append(row);
  }
}
function saveSelections() {
  try { sessionStorage.setItem("arvin.bag", JSON.stringify(selections)); } catch {}
  showSelections();
}
document.getElementById("bagOpen").onclick = () => bag.showModal();
document.addEventListener("tryon:cart", ({detail}) => {
  const {sku, name, color, size} = detail;
  selections.push({sku,name,color,size});
  saveSelections();
});
showSelections();
