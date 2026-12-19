// Run with the local demo server running (npm run dev).
import { chromium } from "playwright";
import sharp from "sharp";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args:["--enable-unsafe-swiftshader"]});
try {
  const page = await browser.newPage();
  await page.goto(new URL("/test/browser/harness.html",process.argv[2] || "http://localhost:8080").href);
  const items = await page.evaluate(async () => (await (await fetch("/products.json")).json()).products);
  await mkdir("site/frames",{recursive:true});
  for (const product of items) {
    if (!/^AR-1[0-9]{2}$/.test(product.id)) continue;
    const url = await page.evaluate(async p => {
      const {renderThumbnails} = await import("/src/engine/thumbs.js");
      return (await renderThumbnails([p],{size:840,ratio:0.72,yaw:0.24,pitch:0.16}))[0];
    }, product);
    const file = "site/frames/"+product.id+".webp";
    const result = await sharp(Buffer.from(url.split(",")[1],"base64")).trim({threshold:3}).webp({quality:94}).toFile(file);
    console.log(file,result.width,result.height);
  }
} finally { await browser.close(); }
