// Renders an HTML deliverable in headless Chromium and returns screenshots.
// Used by the Landlord (so the Inspector sees the real page) and by the Agent (to check its own work).
//
// Safety: the page runs with all network requests blocked except data: and blob: URLs,
// JavaScript is allowed but time-limited, and each render gets a fresh browser context.

let browserPromise = null;

async function getBrowser() {
  if (!browserPromise) {
    browserPromise = import("playwright")
      .then(({ chromium }) => chromium.launch({ args: ["--no-sandbox", "--disable-dev-shm-usage"] }))
      .catch((e) => {
        browserPromise = null;
        throw e;
      });
  }
  return browserPromise;
}

/** Pull a full HTML document out of a deliverable (a ```html fence, or raw <!doctype>/<html>). */
export function extractHtml(text) {
  if (!text) return null;
  const fence = text.match(/```html\s*\n([\s\S]*?)```/i);
  if (fence) return fence[1];
  const start = text.search(/<!doctype html|<html[\s>]/i);
  if (start === -1) return null;
  const end = text.toLowerCase().lastIndexOf("</html>");
  return text.slice(start, end === -1 ? undefined : end + 7);
}

const VIEWS = {
  desktop: { width: 1280, height: 800, maxHeight: 2400 },
  mobile: { width: 390, height: 844, maxHeight: 2400 },
};

/**
 * Render HTML and return { desktop, mobile } PNG buffers plus console errors.
 * Throws if Chromium can't start; returns null if there is no HTML.
 */
export async function renderHtml(html, { timeoutMs = 10_000 } = {}) {
  if (!html) return null;
  const browser = await getBrowser();
  const out = { errors: [] };
  for (const [name, v] of Object.entries(VIEWS)) {
    const context = await browser.newContext({
      viewport: { width: v.width, height: v.height },
      javaScriptEnabled: true,
      offline: true,
    });
    try {
      await context.route("**/*", (route) => {
        const u = route.request().url();
        return u.startsWith("data:") || u.startsWith("blob:") || u === "about:blank" ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      page.setDefaultTimeout(timeoutMs);
      page.on("pageerror", (e) => out.errors.length < 5 && out.errors.push(String(e.message).slice(0, 200)));
      await page.setContent(html, { waitUntil: "load", timeout: timeoutMs }).catch(() => {});
      await page.waitForTimeout(300); // let fonts/animations settle
      const height = await page.evaluate(() => document.documentElement.scrollHeight).catch(() => v.height);
      out[name] = await page.screenshot({
        type: "png",
        fullPage: true,
        clip: { x: 0, y: 0, width: v.width, height: Math.min(Math.max(height, v.height), v.maxHeight) },
        timeout: timeoutMs,
      });
    } finally {
      await context.close().catch(() => {});
    }
  }
  out.errors = [...new Set(out.errors)];
  return out;
}

/** Turn a render result into image blocks for askJSON. */
export function renderImages(r) {
  if (!r) return [];
  return ["desktop", "mobile"].filter((k) => r[k]).map((k) => ({ mediaType: "image/png", data: r[k].toString("base64") }));
}
