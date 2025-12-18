import { chromium } from "playwright";
import { writeFile } from "node:fs/promises";
import path from "node:path";

const url = "https://cluely.com/";
const outDir = path.join(process.cwd(), "snapshots", "cluely");

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(2000);

const extracted = await page.evaluate(() => {
  const root = document.querySelector("body > div[vaul-drawer-wrapper]");
  if (!root) {
    return null;
  }

  const clone = root.cloneNode(true);

  clone.querySelectorAll("script, noscript, iframe").forEach((node) => {
    node.remove();
  });

  clone.querySelectorAll("[src]").forEach((node) => {
    const value = node.getAttribute("src");
    if (value && value.startsWith("/")) {
      node.setAttribute("src", `${location.origin}${value}`);
    }
  });

  clone.querySelectorAll("[srcset]").forEach((node) => {
    const value = node.getAttribute("srcset");
    if (!value) {
      return;
    }

    const updated = value
      .split(",")
      .map((entry) => {
        const trimmed = entry.trim();
        const parts = trimmed.split(" ");
        const url = parts[0];
        if (url.startsWith("/")) {
          parts[0] = `${location.origin}${url}`;
        }
        return parts.join(" ");
      })
      .join(", ");

    node.setAttribute("srcset", updated);
  });

  return {
    htmlClass: document.documentElement.getAttribute("class") || "",
    bodyClass: document.body.getAttribute("class") || "",
    html: clone.outerHTML,
  };
});

await browser.close();

if (!extracted) {
  throw new Error("Could not find main content wrapper.");
}

await writeFile(path.join(outDir, "content.html"), extracted.html);
await writeFile(
  path.join(outDir, "meta.json"),
  JSON.stringify(
    {
      htmlClass: extracted.htmlClass,
      bodyClass: extracted.bodyClass,
    },
    null,
    2
  )
);

console.log(`Saved content snapshot to ${outDir}`);
