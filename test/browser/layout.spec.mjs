import { test, expect } from "@playwright/test";

const sizes = [[320,568],[390,844],[740,360],[844,390],[1024,768],[1366,768]];
async function fits(page,width,height) {
  await page.setViewportSize({width,height});
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
}

test("store filter reset, Persian codes and responsive overlay", async ({page}) => {
  await page.route(/https:\/\/(assets2.glasses.com|assets2.oakley.com|cdn.shopify.com)\//, route =>
    route.fulfill({ contentType:"image/svg+xml", body:'<svg xmlns="http://www.w3.org/2000/svg" width="160" height="80"/>' }));
  await page.goto("/");
  const cards = page.locator(".pcard");
  await expect(cards).toHaveCount(32);
  for(const [w,h] of sizes) {
    await fits(page,w,h);
    expect(await page.locator(".productFoot button").first().evaluate(b => b.offsetHeight)).toBeGreaterThanOrEqual(44);
  }
  await page.locator('button[data-brand="Oakley"]').click();
  await expect(cards).toHaveCount(9);
  await page.locator('button[data-material="polymer"]').click();
  await expect(cards).toHaveCount(9);
  await page.locator("#resetFilters").click();
  await page.locator("#productSearch").fill("AR ۱۰۳");
  await expect(cards).toHaveCount(1);
  await page.locator("#resetFilters").click();
  await expect(cards).toHaveCount(32);
  await cards.nth(2).locator("button").click();
  const host = page.locator("virtual-tryon");
  await expect(host.locator(".gateMark img")).toHaveAttribute("src",/0RB3025__002_58/);
  for(const [w,h] of sizes) {
    await fits(page,w,h);
    for(const id of ["#close","#start","#photoStart"]) await expect(host.locator(id)).toBeInViewport();
  }
  await host.evaluate(el => el.addToCart());
  await page.keyboard.press("Escape");
  await expect(host).toBeHidden();
  await page.reload();
  await page.locator("#bagOpen").click();
  await expect(page.locator("#bagRows")).toContainText("Aviator");
  await page.locator("#bagRows button").click();
  await expect(page.locator("#bagCount")).toHaveText("۰");
});

test("capture and editor controls stay accessible without overlapping previews", async ({page}) => {
  for(const path of ["build.html","studio.html"]) {
    await page.goto("/"+path);
    if (path === "studio.html") {
      await page.waitForFunction(() => document.getElementById("viewSide").onclick);
      await page.locator("#viewSide").click();
      await expect(page.locator("#toggleTurn")).not.toBeChecked();
      await page.locator("#viewTurn").click();
      await expect(page.locator("#toggleTurn")).toBeChecked();
    }
    for(const [w,h] of sizes) {
      await fits(page,w,h);
      if (path === "build.html") {
        const tools = await page.locator(".stageTools").boundingBox();
        const cuts = await page.locator(".cuts").boundingBox();
        expect(tools.y+tools.height).toBeLessThanOrEqual(cuts.y+1);
      } else {
        await expect(page.locator("#btnCatalog")).toBeInViewport();
        await expect(page.locator("#btnTryOn")).toBeInViewport();
      }
    }
  }
});
