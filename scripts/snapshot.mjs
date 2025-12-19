import { chromium } from "playwright";
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

const args = process.argv.slice(2);
const getArg = (name, fallback) => {
  const idx = args.indexOf(name);
  if (idx === -1 || idx + 1 >= args.length) {
    return fallback;
  }
  return args[idx + 1];
};

const url = getArg("--url", "https://cluely.com/");
const outDir = getArg(
  "--out",
  path.join(process.cwd(), "snapshots", "cluely")
);
const waitUntil = getArg("--wait", "networkidle");
const timeoutMs = Number(getArg("--timeout", "30000"));
const headed = args.includes("--headed");
const pause = args.includes("--pause");

await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
});

try {
  await page.goto(url, { waitUntil, timeout: timeoutMs });
} catch (err) {
  if (waitUntil !== "domcontentloaded") {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  } else {
    throw err;
  }
}
await page.waitForTimeout(2000);

if (pause) {
  console.log("Press Enter to capture...");
  await new Promise((resolve) => process.stdin.once("data", resolve));
}

const html = await page.content();
const bodyHtml = await page.evaluate(() => document.body.innerHTML);
const cssLinks = await page.$$eval('link[rel="stylesheet"]', (links) =>
  links.map((link) => link.href)
);
const inlineStyles = await page.$$eval("style", (styles) =>
  styles.map((style) => style.textContent || "")
);

const cssContents = [];
for (const href of cssLinks) {
  const res = await fetch(href);
  cssContents.push(await res.text());
}
cssContents.push(...inlineStyles);

await writeFile(path.join(outDir, "page.html"), html);
await writeFile(path.join(outDir, "body.html"), bodyHtml);
await writeFile(path.join(outDir, "styles.css"), cssContents.join("\n\n"));

await browser.close();

console.log(`Saved snapshot to ${outDir}`);
