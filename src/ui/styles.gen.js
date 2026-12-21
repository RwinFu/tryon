/* ساخته‌شده از src/ui/styles.css توسط tools/build.mjs — دستی ویرایش نکنید */
export default `/* ══════════════════════════════════════════════════════════════════
   Virtual Try-On — شِلِ «پرو با دوربین»
   یک قابِ دوربین + یک قفسهٔ چهارردیفی. هیچ کنترلِ شناوری روی صورت.
   توکن‌ها از host قابل بازنویسی‌اند: --vt-accent, --vt-shelf, …
   مستند: docs/UI-SPEC.md · تصمیم‌ها: docs/UI-XRAY.md
   ══════════════════════════════════════════════════════════════════ */
:host {
  --vt-accent: #9d2c1a;
  --vt-accent-2: #f0d2c8;
  --vt-ink: #12110f;
  --vt-surface: #0b0c0c;
  --vt-shelf: #111313;
  --vt-text: #f5f1ea;
  --vt-muted: rgba(245, 241, 234, 0.6);
  --vt-line: rgba(245, 241, 234, 0.14);
  --vt-good: #62c894;
  --vt-warn: #e0a53d;
  --vt-bad: #e2806f;
  --vt-font: Vazirmatn, "IRANSans", system-ui, Tahoma, sans-serif;
  --vt-shadow: 0 30px 80px rgba(0, 0, 0, 0.55);
  display: block;
  position: relative;
  font-family: var(--vt-font);
  color: var(--vt-text);
  -webkit-tap-highlight-color: transparent;
  contain: layout paint;
}
:host([hidden]) {
  display: none !important;
}
* {
  box-sizing: border-box;
  margin: 0;
}
button,
input {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
  border: 0;
  background: none;
  touch-action: manipulation;
}
:focus-visible {
  outline: 2px solid var(--vt-text);
  outline-offset: 2px;
  border-radius: 6px;
}

/* ── چیدمان: صحنه بالا، قفسه پایین ───────────────────────────────── */
.wrap {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: inherit;
  background: var(--vt-surface);
  isolation: isolate;
}
.stage-wrap {
  contain: layout paint style;
}
.stage {
  position: relative;
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  background: radial-gradient(120% 90% at 50% 30%, #1c1f1f 0, #0c0d0d 62%, #070808 100%);
  overflow: hidden;
  isolation: isolate;
}
.stage canvas {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  /* خطِ چشم کمی بالاتر از مرکز تا چانه/سینه جا نگیرد */
  object-position: center 42%;
  transform: scaleX(var(--vt-mirror, -1));
}
#sh,
#gl,
#oc,
#mesh {
  pointer-events: none;
}
/* عکسِ آپلودی نباید بریده شود؛ همهٔ لایه‌ها همان نگاشت را دارند. */
.stage.photo-mode canvas {
  object-fit: contain;
  object-position: center;
}

/* راهنمای کادرِ صورت: فقط تا قفل‌شدن روی صورت */
.faceGuide {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  width: min(58vw, 280px);
  aspect-ratio: 0.78;
  left: 50%;
  top: 46%;
  transform: translate(-50%, -50%);
  border: 1px solid rgba(255, 255, 255, 0.2);
  border-radius: 48% 48% 44% 44%;
  opacity: 0.5;
  mask: linear-gradient(#0000 0 8%, #000 22% 78%, #0000 94%);
  transition: opacity 0.24s;
}
.faceGuide::before,
.faceGuide::after {
  content: "";
  position: absolute;
  width: 16px;
  height: 16px;
  border-color: rgba(255, 255, 255, 0.7);
}
.faceGuide::before {
  inset: 18% auto auto -1px;
  border-inline-start: 2px solid;
  border-top: 2px solid;
}
.faceGuide::after {
  inset: auto -1px 18% auto;
  border-inline-end: 2px solid;
  border-bottom: 2px solid;
}
.stage.photo-mode .faceGuide,
.stage.tracked .faceGuide {
  opacity: 0;
}
/* ── نوارِ بالا: بستن + نامِ برند ─────────────────────────────────── */
.bar {
  position: absolute;
  z-index: 12;
  inset-inline: 0;
  top: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: max(8px, env(safe-area-inset-top)) 12px 34px;
  background: linear-gradient(180deg, rgba(5, 7, 7, 0.55), rgba(5, 7, 7, 0));
  pointer-events: none;
}
.bar > * {
  pointer-events: auto;
}
.mark {
  margin-inline-start: auto;
  padding-inline: 4px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.2px;
  color: rgba(255, 255, 255, 0.66);
  text-shadow: 0 1px 10px rgba(0, 0, 0, 0.6);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 46%;
}
#close {
  position: absolute;
  z-index: 25;
  inset-inline-start: 12px;
  top: max(8px, env(safe-area-inset-top));
}
:host(.mode-overlay) .bar {
  padding-inline-start: 64px;
}
.ghost {
  width: 44px;
  height: 44px;
  flex: 0 0 auto;
  display: grid;
  place-items: center;
  border-radius: 50%;
  color: #fff;
  background: rgba(12, 14, 14, 0.5);
  border: 1px solid var(--vt-line);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  transition: transform 0.15s, background 0.2s;
}
.ghost:active {
  transform: scale(0.94);
}
.ghost.wide {
  width: auto;
  padding: 0 13px 0 10px;
  gap: 7px;
  display: inline-flex;
  align-items: center;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
}
.ghost.wide span {
  padding-inline-end: 1px;
}
.ghost[hidden] {
  display: none;
}

/* ── وضعیت: یک خط، فقط وقتی حرفی هست ────────────────────────────── */
.status {
  position: absolute;
  z-index: 11;
  top: calc(env(safe-area-inset-top) + 56px);
  inset-inline: 0;
  display: flex;
  justify-content: center;
  pointer-events: none;
  opacity: 0;
  transition: opacity 0.28s;
}
.status.show {
  opacity: 1;
}
.status span {
  max-width: min(84%, 340px);
  padding: 6px 13px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
  text-align: center;
  color: #fff;
  background: rgba(10, 12, 12, 0.55);
  border: 1px solid var(--vt-line);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.status[data-state="error"] span {
  color: #ffd9d3;
  border-color: rgba(226, 128, 111, 0.45);
}

/* ── راهنمای گذرا: بالای قفسه، نه روی پیشانی ────────────────────── */
.hint {
  position: absolute;
  z-index: 12;
  inset-inline: 0;
  bottom: 12px;
  margin-inline: auto;
  width: fit-content;
  max-width: min(420px, calc(100% - 24px));
  padding: 9px 14px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 650;
  line-height: 1.55;
  text-align: center;
  color: #fff;
  background: rgba(10, 12, 12, 0.84);
  border: 1px solid var(--vt-line);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  opacity: 0;
  transform: translateY(6px);
  transition: opacity 0.28s, transform 0.28s;
  pointer-events: none;
}
.hint.show {
  opacity: 1;
  transform: none;
}

/* ── قفسه ────────────────────────────────────────────────────────── */
.shelf {
  position: relative;
  z-index: 6;
  flex: 0 0 auto;
  display: grid;
  gap: 8px;
  padding: 10px 12px calc(10px + env(safe-area-inset-bottom));
  background: var(--vt-shelf);
  border-top: 1px solid var(--vt-line);
}
.shelfHead {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}
.prod {
  font-size: 13.5px;
  font-weight: 800;
  letter-spacing: -0.1px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.price {
  flex: 0 0 auto;
  font-size: 13px;
  font-weight: 700;
  direction: ltr;
  white-space: nowrap;
}
.price small {
  font-size: 9px;
  font-weight: 700;
  opacity: 0.6;
}
.fitline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 16px;
  font-size: 11px;
  font-weight: 600;
  color: var(--vt-muted);
}
.fitline em {
  font-style: normal;
}
.fitline i {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.7;
}
.fitline[data-state="good"] {
  color: var(--vt-good);
}
.fitline[data-state="warn"] {
  color: var(--vt-warn);
}
.fitline[data-state="bad"] {
  color: var(--vt-bad);
}

.rail {
  display: flex;
  gap: 8px;
  padding: 2px 2px 4px;
  overflow-x: auto;
  scroll-snap-type: x proximity;
  overscroll-behavior-inline: contain;
  scrollbar-width: none;
}
.rail::-webkit-scrollbar {
  display: none;
}
.card {
  position: relative;
  flex: 0 0 auto;
  width: 76px;
  height: 54px;
  padding: 7px 8px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  background: #1a1d1d;
  border: 1px solid var(--vt-line);
  scroll-snap-align: center;
  transition: transform 0.18s, background 0.18s, border-color 0.18s;
}
.card img,
.card svg {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.45));
}
.card[aria-pressed="true"] {
  background: var(--vt-text);
  border-color: var(--vt-text);
  transform: translateY(-2px);
}
.card[aria-pressed="true"] img,
.card[aria-pressed="true"] svg {
  filter: none;
}
.card.rec::after {
  content: "";
  position: absolute;
  top: 5px;
  inset-inline-end: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--vt-accent);
}
.card[data-fidelity="preview"]::after {
  content: "~";
  position: absolute;
  top: 2px;
  inset-inline-start: 6px;
  font-size: 9px;
  font-weight: 900;
  color: rgba(255, 255, 255, 0.45);
}
.card[aria-pressed="true"][data-fidelity="preview"]::after {
  color: rgba(0, 0, 0, 0.4);
}

.swatches {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 0;
}
.dot {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.2);
  transition: transform 0.16s, border-color 0.16s;
}
.dot[aria-pressed="true"] {
  border-color: var(--vt-text);
  transform: scale(1.06);
}
.cta {
  width: 100%;
  min-height: 48px;
  padding: 0 18px;
  display: grid;
  place-items: center;
  border-radius: 14px;
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.1px;
  color: #fff;
  background: var(--vt-accent);
  transition: filter 0.18s, transform 0.14s;
}
.cta:active {
  transform: scale(0.99);
  filter: brightness(0.96);
}
.cta[hidden] {
  display: none;
}

/* ── خوش‌آمد ─────────────────────────────────────────────────────── */
.gate {
  position: absolute;
  z-index: 20;
  inset: 0;
  display: grid;
  place-items: center;
  padding: 20px;
  overflow: auto;
  background: radial-gradient(120% 90% at 50% 6%, #23282c 0, #15181b 46%, #0a0b0c 100%);
}
.gate[hidden] {
  display: none;
}
.gateCard {
  width: min(100%, 360px);
  display: grid;
  justify-items: center;
  gap: 10px;
  text-align: center;
}
.gateMark {
  display: grid;
  place-items: center;
  height: 30px;
  color: var(--vt-text);
  opacity: 0.92;
}
.gateMark svg {
  width: 76px;
  height: auto;
}
.gate h2 {
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.3px;
  line-height: 1.3;
}
.sub {
  max-width: 290px;
  font-size: 12.5px;
  line-height: 1.9;
  color: var(--vt-muted);
}
.gateProd {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  margin: 2px auto 4px;
  padding: 6px 13px;
  border-radius: 999px;
  border: 1px solid var(--vt-line);
  font-size: 11px;
  color: var(--vt-muted);
}
.gateProd[hidden] {
  display: none;
}
.gateProd b {
  font-weight: 700;
  color: var(--vt-text);
}
.gateProd small {
  direction: ltr;
  font-size: 10px;
}
#gateBody {
  display: grid;
  justify-items: center;
  gap: 8px;
  width: 100%;
}
#gateBusy:empty {
  display: none;
}
.gateActions {
  display: grid;
  gap: 8px;
  width: 100%;
  margin-top: 4px;
}
.link {
  min-height: 44px;
  padding: 0 12px;
  border-radius: 12px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--vt-text);
  opacity: 0.86;
  text-decoration: underline;
  text-decoration-thickness: 1px;
  text-underline-offset: 5px;
}
.link:active {
  opacity: 1;
}
.priv {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: 6px;
  max-width: 290px;
  margin-top: 2px;
  font-size: 9.5px;
  line-height: 1.8;
  color: rgba(245, 241, 234, 0.44);
}
.priv span {
  color: var(--vt-good);
}
.err {
  width: 100%;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 11px;
  line-height: 1.8;
  text-align: start;
  color: #ffd9d3;
  background: rgba(120, 30, 20, 0.34);
  border: 1px solid rgba(226, 128, 111, 0.4);
}
.err code {
  display: block;
  margin-top: 5px;
  font-size: 9px;
  opacity: 0.7;
  direction: ltr;
  white-space: normal;
  word-break: break-word;
}
.spin {
  width: 28px;
  height: 28px;
  margin: 2px auto 10px;
  border-radius: 50%;
  border: 2px solid rgba(255, 255, 255, 0.18);
  border-top-color: var(--vt-accent-2);
  animation: spin 0.9s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(1turn);
  }
}

/* ── تُست (بالای قفسه، داخل صحنه) ───────────────────────────────── */
.vt-toast {
  position: absolute;
  z-index: 15;
  inset-inline: 14px;
  bottom: 58px;
  width: fit-content;
  margin-inline: auto;
  padding: 10px 14px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 650;
  text-align: center;
  color: #fff;
  background: rgba(10, 12, 12, 0.9);
  border: 1px solid var(--vt-line);
}

/* ── پنل‌های اختیاری (برگهٔ فیت / اسکن) ──────────────────────────── */
.sheet {
  position: absolute;
  z-index: 14;
  inset-inline: 0;
  bottom: 0;
  max-height: min(72%, 560px);
  overflow: auto;
  padding: 16px 16px calc(18px + env(safe-area-inset-bottom));
  background: linear-gradient(180deg, rgba(18, 21, 22, 0.98), rgba(10, 12, 12, 0.99));
  border-top: 1px solid var(--vt-line);
  border-radius: 24px 24px 0 0;
  box-shadow: var(--vt-shadow);
  transform: translateY(101%);
  transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}
.sheet.open {
  transform: none;
}
.sheet h3 {
  font-size: 16px;
  font-weight: 800;
  margin-bottom: 4px;
}
.lead {
  font-size: 11px;
  line-height: 1.85;
  color: var(--vt-muted);
  margin-bottom: 12px;
}
.specgrid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}
.specgrid div {
  padding: 9px 4px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.045);
  border: 1px solid var(--vt-line);
  text-align: center;
}
.specgrid b {
  display: block;
  font-size: 15px;
  font-weight: 800;
  direction: ltr;
}
.specgrid span {
  display: block;
  margin-top: 2px;
  font-size: 8.5px;
  color: var(--vt-muted);
}
.fitrow {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px 10px;
  padding: 10px 0;
  border-top: 1px solid rgba(255, 255, 255, 0.07);
  align-items: center;
}
.fitrow b {
  font-size: 12px;
  font-weight: 750;
}
.fitrow span {
  grid-column: 1 / -1;
  font-size: 10px;
  line-height: 1.7;
  color: var(--vt-muted);
}
.tag {
  padding: 4px 9px;
  border-radius: 99px;
  font-size: 9px;
  font-weight: 800;
  white-space: nowrap;
  border: 1px solid currentColor;
}
.tag[data-status="good"] {
  color: var(--vt-good);
}
.tag[data-status="warn"] {
  color: var(--vt-warn);
}
.tag[data-status="bad"] {
  color: var(--vt-bad);
}
.rowEnd {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}
.btn {
  flex: 1;
  min-height: 44px;
  padding: 0 14px;
  display: grid;
  place-items: center;
  border-radius: 12px;
  border: 1px solid var(--vt-line);
  background: rgba(255, 255, 255, 0.05);
  font-size: 11.5px;
  font-weight: 750;
}
.btn.small {
  min-height: 34px;
  font-size: 11px;
  border-radius: 10px;
}
.field {
  display: grid;
  gap: 6px;
  margin: 10px 0;
  padding: 11px;
  border: 1px solid var(--vt-line);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.03);
}
.field label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 700;
}
.field .num {
  width: 100%;
  height: 44px;
  border-radius: 12px;
  border: 1px solid var(--vt-line);
  background: rgba(0, 0, 0, 0.28);
  padding: 0 12px;
  font-size: 16px;
  font-weight: 800;
  direction: ltr;
}
.field .bar {
  height: 5px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.field .bar > i {
  display: block;
  height: 100%;
  width: 0;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--vt-accent), var(--vt-accent-2));
  transition: width 0.18s linear;
}
.field.scanSteps {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 9px 11px;
  margin: 10px 0 0;
}
.field.scanSteps .step {
  padding: 3px 9px;
  border-radius: 999px;
  border: 1px solid var(--vt-line);
  font-size: 10.5px;
  font-weight: 700;
  color: var(--vt-muted);
  white-space: nowrap;
}
.field.scanSteps .step.ok {
  color: var(--vt-good);
  border-color: rgba(98, 200, 148, 0.4);
}
.field.scanSteps .step.now {
  color: #0b0f13;
  background: var(--vt-accent);
  border-color: var(--vt-accent);
}
.field.scanSteps .sep {
  flex: 1;
  height: 1px;
  background: var(--vt-line);
}
.switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 12px;
  border: 1px solid var(--vt-line);
  font-size: 11.5px;
  font-weight: 700;
}
.switch small {
  display: block;
  margin-top: 2px;
  font-size: 9px;
  font-weight: 500;
  color: var(--vt-muted);
}
.switch input {
  display: none;
}
.switch i {
  position: relative;
  flex: 0 0 auto;
  width: 42px;
  height: 24px;
  border-radius: 99px;
  background: #45494e;
  transition: background 0.2s;
}
.switch i::after {
  content: "";
  position: absolute;
  top: 3px;
  inset-inline-start: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transition: inset-inline-start 0.2s;
}
.switch input:checked + i {
  background: var(--vt-accent);
}
.switch input:checked + i::after {
  inset-inline-start: 21px;
  background: #17120b;
}
table.scanTable {
  width: 100%;
  margin-top: 6px;
  border-collapse: collapse;
  font-size: 11.5px;
}
table.scanTable td {
  padding: 6px 2px;
  border-bottom: 1px solid var(--vt-line);
  color: var(--vt-muted);
}
table.scanTable td:last-child {
  text-align: end;
  direction: ltr;
  font-weight: 800;
  color: var(--vt-text);
  font-variant-numeric: tabular-nums;
}
.field.scanPreview canvas {
  display: block;
  border-radius: 12px;
  border: 1px solid var(--vt-line);
  background: radial-gradient(120% 90% at 50% 12%, #1b232b 0%, #0a0e12 74%);
}
.field.scanPreview .rowbtns {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}

/* ── تمِ روشن ────────────────────────────────────────────────────── */
:host([theme="light"]) {
  --vt-surface: #f7f4ee;
  --vt-shelf: #ffffff;
  --vt-text: #15181a;
  --vt-muted: rgba(21, 24, 26, 0.58);
  --vt-line: rgba(21, 24, 26, 0.12);
  --vt-shadow: 0 20px 60px rgba(15, 20, 26, 0.18);
}
:host([theme="light"]) .card {
  background: #f2efe8;
}
:host([theme="light"]) .card[aria-pressed="true"] {
  background: #15181a;
  border-color: #15181a;
}
:host([theme="light"]) .card[aria-pressed="true"] img,
:host([theme="light"]) .card[aria-pressed="true"] svg {
  filter: invert(1);
}
:host([theme="light"]) .dot {
  border-color: rgba(0, 0, 0, 0.18);
}
:host([theme="light"]) .dot[aria-pressed="true"] {
  border-color: #15181a;
}
:host([theme="light"]) .gate {
  background: radial-gradient(120% 90% at 50% 6%, #ffffff 0, #f2eee6 52%, #e7e1d6 100%);
}
:host([theme="light"]) .priv {
  color: rgba(21, 24, 26, 0.42);
}
:host([theme="light"]) .mark {
  color: rgba(21, 24, 26, 0.6);
  text-shadow: none;
}
:host([theme="light"]) .ghost {
  color: #15181a;
  background: rgba(255, 255, 255, 0.82);
}
:host([theme="light"]) .sheet {
  background: linear-gradient(180deg, #ffffff, #f5f3ee);
}
:host([theme="light"]) .vt-toast {
  color: #15181a;
  background: rgba(255, 255, 255, 0.94);
}

/* ── نمایشگرِ بزرگ: کارتِ عمودیِ وسط‌چین روی زمینهٔ تیره ─────────── */
@media (min-width: 760px) {
  :host(.mode-overlay) {
    display: grid;
    place-items: center;
    background: rgba(6, 7, 7, 0.72);
    backdrop-filter: blur(8px);
    -webkit-backdrop-filter: blur(8px);
  }
  :host(.mode-overlay) .wrap {
    position: relative;
    inset: auto;
    width: min(420px, calc(100vw - 48px));
    height: min(780px, calc(100dvh - 48px));
    margin: auto;
    border-radius: 26px;
    box-shadow: var(--vt-shadow);
    overflow: hidden;
  }
}

/* ── گوشی‌های کوتاه: قفسه فشرده می‌شود، ریل هرگز حذف نمی‌شود ───── */
@media (max-height: 620px) {
  .shelf {
    gap: 6px;
    padding-block: 8px;
  }
  .card {
    width: 64px;
    height: 46px;
  }
  .cta {
    min-height: 44px;
    font-size: 13px;
  }
  .fitline {
    min-height: 14px;
    font-size: 10.5px;
  }
  .faceGuide {
    width: min(46vw, 200px);
  }
}
@media (max-width: 360px) {
  .shelf {
    padding-inline: 10px;
  }
  .card {
    width: 66px;
    height: 48px;
  }
  .gate h2 {
    font-size: 20px;
  }
}

@media (prefers-reduced-motion: reduce) {
  * {
    animation-duration: 0.001s !important;
    transition-duration: 0.001s !important;
  }
}

.shelf, .gate, .gateCard, #gateBody { min-width:0; grid-template-columns:minmax(0,1fr); }
.gate { padding: max(54px,env(safe-area-inset-top)) 18px max(16px,env(safe-area-inset-bottom)); }
.gateCard { margin:auto; }
.gateProd { max-width:100%; flex-wrap:wrap; justify-content:center; border-radius:14px; font-size:12px; }
.gateProd b,.gateProd small,.sheet { overflow-wrap:anywhere; }
.gateMark:has(img) { width:82%; height:clamp(68px,15dvh,136px); margin-bottom:10px; }
.gateMark img {width:100%; height:100%; min-height:0; object-fit:contain; filter:drop-shadow(0 9px 5px #0002); }
.gateActions .link {text-decoration:none; border:1px solid var(--vt-line); font-size:14px;}
.gate .priv {font-size:11.5px; color:var(--vt-muted);}
.field.scanPreview canvas {max-width:100%;height:auto;}
.sheet {overscroll-behavior:contain;}
.sheet:not(.open) {visibility:hidden;}
.card:has(img), :host([theme="light"]) .card:has(img) {background:#f4efe6;}
.card[aria-pressed="true"]:has(img) {box-shadow:inset 0 0 0 3px var(--vt-accent);}
:host([theme="light"]) .card[aria-pressed="true"] img {filter:none;}
@media (min-width:760px) and (min-height:521px) {
  :host(.mode-overlay) .wrap {width:min(720px,92vw); height:min(850px,93dvh);}
  :host(.mode-overlay) .gateCard {width:min(100%,404px);gap:15px;}
  :host(.mode-overlay) .rail {scrollbar-width:thin; padding-bottom:9px;}
  :host(.mode-overlay) .rail::-webkit-scrollbar {display:block; height:7px;}
  :host(.mode-overlay) .rail::-webkit-scrollbar-thumb {background:#958c82;border-radius:8px;}
  :host(.mode-overlay) .card {width:94px;height:60px;}
  :host(.mode-overlay) .shelf {padding:14px 20px;}
  :host(.mode-overlay) .prod {font-size:16px;}
}
@media (max-height:520px) and (min-width:560px) {
  :host(.mode-overlay) .wrap {width:100%;height:100%;border-radius:0;flex-direction:row;}
  :host(.mode-overlay) .shelf {width:clamp(202px,34vw,310px);max-height:100%;overflow:auto;align-content:center;align-content:safe center;}
  :host(.mode-overlay) .shelfHead {flex-wrap:wrap;gap:4px;}
  :host(.mode-overlay) .faceGuide {width:min(41dvh,180px);}
  .gate {padding:12px 58px;}
  .gateCard {gap:6px;width:100%;max-width:490px;}
  .gateMark,.gateMark:has(img) {display:none;}
  .gateActions {grid-template-columns:1fr 1fr;}
  .gate .sub,.gate .priv {max-width:100%;font-size:12px;}
  .gateProd {margin:0;}
  .sheet {max-height:92%;}
}
:host([theme="light"]) .card[aria-pressed="true"]:has(img) {background:#fff;border-color:var(--vt-accent);}
:host([theme="light"]) .fitline[data-state="warn"] {color:#925100;}
:host([theme="light"]) .fitline[data-state="good"] {color:#176442;}
:host([theme="light"]) .fitline[data-state="bad"] {color:#973529;}
:host([theme="light"]) .stage .mark {color:white;text-shadow:0 1px 5px #000;}
:host([theme="light"]) .gate .priv {color:#5d5851;}

/* Keep the camera rectangle stable while the scanner replaces the shelf. */
.measuring .shelf { visibility:hidden; pointer-events:none; }
.measuring .stage :is(#gl,#oc,#sh,.bar,.hint,.status,.faceGuide) {visibility:hidden;}
#scanDock:not([hidden]) {
  position:absolute; inset-inline:0; bottom:0; height:var(--scan-space);
  z-index:9; display:grid; align-content:center; gap:9px; padding:12px 20px;
  background:#0b1c21; color:#edfffc; overflow:auto;
}
#scanDock>div {display:flex;justify-content:space-between;font-size:15px;}
#scanMeter {width:100%;height:7px;accent-color:#5effdb;border:0;border-radius:8px;overflow:hidden;}
#scanMeter::-webkit-progress-bar {background:#294449;}
#scanMeter::-webkit-progress-value {background:#5effdb;}
#scanPct {color:#5effdb;}
#scanHint {font-size:13px;line-height:1.55;}
#cancelScan,#scanDetails {min-height:44px;font-size:13px;font-weight:700;border-radius:12px;}
#cancelScan {color:#d9f9f4;border:1px solid #47716d;}
#scanDetails {background:#d9faf0;color:#115e50;}
#sheetClose {min-height:44px;}
.sheet .rowEnd {position:sticky;bottom:0;background:var(--vt-shelf);padding:4px;}
.card {font-size:10px;overflow-wrap:anywhere;overflow:hidden;}
@media (max-height:520px) and (min-width:560px) {
  :host(.mode-overlay) #scanDock:not([hidden]) {inset-inline-start:auto; width:clamp(202px,34vw,310px);height:100%;padding:12px;}
}

.scanActions {display:flex;gap:6px;min-width:0;}
.scanActions:not(:has(button:not([hidden]))) {display:none;}
.scanActions button[hidden], .rail .card[hidden] {display:none;}
#scanDetails {flex:1;min-width:0;padding:4px 6px;line-height:1.55;}
#togglePicks {font-size:12px;border:1px solid var(--vt-line);border-radius:12px;padding:4px 10px;min-height:44px;}
.stage.photo-mode {container-type:inline-size;}
.photo-mode .bar .ghost.wide {white-space:nowrap;flex-shrink:0;}
@container (max-width: 370px) {
  .photo-mode #camReturn span {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);}
  .photo-mode #camReturn {padding:0 12px;}
}
#recRail .card {width:142px;height:auto;min-height:68px;white-space:normal;font-size:13px;font-weight:700;gap:4px;}
#recRail .card small {font-size:11px;font-weight:400;line-height:1.55;}
`;
