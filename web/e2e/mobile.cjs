// Phones and tablets: the right frame for each screen size, the menu drawer, the bottom tabs, the home-screen setup,
// card lists, field sizes, and no sideways scrolling. Read-only on the demo data:
//   npm run db:reset && node e2e/mobile.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };
const IPHONE = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" };
const ANDROID = { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2.6,
  userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" };
const TABLET = { viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true };
const DESKTOP = { viewport: { width: 1280, height: 800 } };
const visible = (p, sel) => p.locator(sel).first().isVisible().catch(() => false);
const sideways = (p) => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);

(async () => {
  const browser = await browser_();
  async function browser_() { return chromium.launch(); }
  const errors = [];
  const open = async (dev, who) => {
    const ctx = await browser.newContext(dev); const p = await ctx.newPage();
    p.on("pageerror", (e) => errors.push(String(e)));
    await signIn(p, BASE, who); return p;
  };

  // ── the head of every page: phone-ready viewport, home-screen app, icons
  {
    const p = await (await browser.newContext(IPHONE)).newPage();
    await p.goto(BASE + "/login");
    const vp = await p.locator('meta[name="viewport"]').getAttribute("content");
    ok(/width=device-width/.test(vp) && /initial-scale=1/.test(vp) && /viewport-fit=cover/.test(vp), `viewport set for phones (${vp})`);
    ok(await p.locator('link[rel="manifest"]').count() === 1, "web app manifest linked");
    ok(await p.locator('link[rel="apple-touch-icon"]').count() >= 1, "iPhone home-screen icon linked");
    ok(await p.locator('meta[name="apple-mobile-web-app-capable"], meta[name="mobile-web-app-capable"]').count() >= 1, "opens like an app from the home screen");
    const m = await (await p.request.get(BASE + "/manifest.webmanifest")).json();
    ok(m.display === "standalone" && m.start_url === "/" && m.icons.some((i) => i.purpose === "maskable"), "manifest: standalone, starts at /, Android maskable icon");
    for (const i of m.icons) ok((await p.request.get(BASE + i.src)).ok(), `icon ${i.src} served`);
  }

  // ── group administrator on an iPhone
  {
    const p = await open(IPHONE, "Pat Coordinator");
    await p.goto(BASE + "/intervals", { waitUntil: "networkidle" });
    ok(!(await p.locator("aside").first().isVisible()), "phone: no sidebar");
    ok(await visible(p, '[data-testid="mobile-top-bar"]'), "phone: top bar");
    ok(await visible(p, '[data-testid="mobile-tabs"]'), "phone: bottom tabs");
    ok(await p.locator('[data-testid="tab-intervals"]').getAttribute("aria-current") === "page", "phone: Intervals tab marked current");
    await p.locator('[data-testid="tab-calendar"]').click(); await p.waitForURL(/\/calendar/);
    ok(await p.locator('[data-testid="tab-calendar"]').getAttribute("aria-current") === "page", "phone: Calendar tab goes to the calendar");
    await p.locator('[data-testid="mobile-menu-tab"]').click();
    const drawer = p.locator('[data-testid="mobile-drawer"]');
    ok(await drawer.isVisible(), "phone: Menu opens the drawer");
    for (const l of ["Participants", "Shifts", "Rules", "Program settings", "Sign out"]) ok(await drawer.getByText(l, { exact: true }).first().isVisible(), `drawer has ${l}`);
    ok(await p.evaluate(() => document.body.style.overflow) === "hidden", "page behind the drawer does not scroll");
    await drawer.getByRole("link", { name: "Participants", exact: true }).click(); await p.waitForURL(/\/participants$/);
    ok(await drawer.waitFor({ state: "hidden", timeout: 3000 }).then(() => true, () => false), "drawer closes after choosing a page");
    await p.locator('[data-testid="mobile-menu-tab"]').click(); await p.keyboard.press("Escape");
    ok(!(await drawer.isVisible()), "Escape closes the drawer");

    // card list
    const head = await p.locator("table.rtable thead").first().isVisible();
    ok(!head, "phone: list table headers hidden (cards instead)");
    const label = await p.evaluate(() => getComputedStyle(document.querySelector("table.rtable td[data-label]"), "::before").content);
    ok(/Email/.test(label), `phone: card lines carry their column name (${label})`);
    const fs = await p.evaluate(() => getComputedStyle(document.querySelector('main input[name="q"]')).fontSize);
    ok(fs === "16px", `phone: search field is 16px so iPhone does not zoom (${fs})`);
    const h = await p.evaluate(() => document.querySelector("main button").getBoundingClientRect().height);
    ok(h >= 36, `phone: buttons are thumb-sized (${h}px)`);

    // labels filled in by the browser on other tables
    await p.goto(BASE + "/rules", { waitUntil: "networkidle" }); await p.waitForTimeout(200);
    ok(await p.locator('[data-testid="rules-table"] td[data-label="Level"]').count() > 0, "phone: rules list shows as labelled cards");

    for (const path of ["/intervals", "/intervals/iv_7", "/intervals/iv_7?tab=schedule", "/participants", "/participants/p01", "/shifts", "/shifts/s_bk", "/assignments", "/assignments/p01",
      "/special-days", "/academic-days", "/vacation", "/requests", "/rules", "/rules/new", "/swaps", "/settings", "/access", "/notifications", "/account", "/import/people", "/calendar", "/institutions", "/roles", "/categories"]) {
      await p.goto(BASE + path, { waitUntil: "networkidle" });
      ok(await sideways(p) <= 0, `phone: ${path} fits the screen width`);
    }
  }

  // ── resident on an Android phone
  {
    const p = await open(ANDROID, "Dr. Adams");
    await p.goto(BASE + "/me", { waitUntil: "networkidle" });
    ok(await visible(p, '[data-testid="tab-me"]') && await visible(p, '[data-testid="tab-alerts"]'), "Android: resident bottom tabs");
    ok(await p.locator('[data-testid="tab-me"]').getAttribute("aria-current") === "page", "Android: My schedule tab current");
    ok(await p.locator('[data-testid="tab-intervals"]').count() === 0, "Android: resident has no admin tabs");
    await p.locator('[data-testid="tab-calendar"]').click(); await p.waitForURL(/\/me\/calendar/);
    ok(await sideways(p) <= 0, "Android: calendar fits");
    for (const path of ["/me", "/account", "/notifications"]) { await p.goto(BASE + path, { waitUntil: "networkidle" }); ok(await sideways(p) <= 0, `Android: ${path} fits`); }
  }

  // ── tablet: top bar and menu button, no bottom tabs, full tables
  {
    const p = await open(TABLET, "Pat Coordinator");
    await p.goto(BASE + "/participants", { waitUntil: "networkidle" });
    ok(await visible(p, '[data-testid="mobile-top-bar"]') && !(await visible(p, '[data-testid="mobile-tabs"]')), "tablet: top bar, no bottom tabs");
    ok(await p.locator("table.rtable thead").first().isVisible(), "tablet: tables keep their columns");
    await p.locator('[data-testid="mobile-menu-button"]').click();
    ok(await p.locator('[data-testid="mobile-drawer"]').isVisible(), "tablet: menu button opens the drawer");
  }

  // ── desktop: unchanged
  {
    const p = await open(DESKTOP, "Pat Coordinator");
    await p.goto(BASE + "/intervals", { waitUntil: "networkidle" });
    ok(await p.locator("aside").first().isVisible(), "desktop: sidebar");
    ok(!(await visible(p, '[data-testid="mobile-top-bar"]')) && !(await visible(p, '[data-testid="mobile-tabs"]')), "desktop: no phone bars");
    const p2 = await open(DESKTOP, "Dr. Adams");
    await p2.goto(BASE + "/me", { waitUntil: "networkidle" });
    ok(await p2.getByRole("navigation", { name: "Main" }).isVisible(), "desktop: resident header links");
  }

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await browser.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
