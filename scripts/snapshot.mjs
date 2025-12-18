import { chromium } from "playwright";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const url = "https://cluely.com/";
const outDir = path.join(process.cwd(), "snapshots", "cluely");

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(2000);

const html = await page.content();
const bodyHtml = await page.evaluate(() => document.body.innerHTML);
const cssLinks = await page.$$eval('link[rel="stylesheet"]', (links) =>
  links.map((link) => link.href)
);

const cssContents = [];
for (const href of cssLinks) {
  const res = await fetch(href);
  cssContents.push(await res.text());
}

await writeFile(path.join(outDir, "page.html"), html);
await writeFile(path.join(outDir, "body.html"), bodyHtml);
await writeFile(path.join(outDir, "styles.css"), cssContents.join("\n\n"));

await browser.close();

console.log(`Saved snapshot to ${outDir}`);
