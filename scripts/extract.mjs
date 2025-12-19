import { chromium } from "playwright";
import { createHash } from "node:crypto";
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
const includeCss = args.includes("--include-css");
const captureAssets = args.includes("--capture-assets");
const maxAssetBytes = Number(getArg("--max-asset-bytes", "8388608"));

const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({
  viewport: { width: 1440, height: 900 },
});

const assetMap = new Map();
const assetRoot = path.join(outDir, "assets");

const ensureDir = async (dir) => {
  await mkdir(dir, { recursive: true });
};

const guessExt = (contentType) => {
  if (!contentType) {
    return "";
  }
  if (contentType.includes("text/css")) {
    return ".css";
  }
  if (contentType.includes("javascript")) {
    return ".js";
  }
  if (contentType.includes("image/png")) {
    return ".png";
  }
  if (contentType.includes("image/jpeg")) {
    return ".jpg";
  }
  if (contentType.includes("image/webp")) {
    return ".webp";
  }
  if (contentType.includes("image/svg+xml")) {
    return ".svg";
  }
  if (contentType.includes("font/woff2")) {
    return ".woff2";
  }
  if (contentType.includes("font/woff")) {
    return ".woff";
  }
  if (contentType.includes("audio/mpeg")) {
    return ".mp3";
  }
  if (contentType.includes("video/mp4")) {
    return ".mp4";
  }
  return "";
};

const urlToLocalPath = (url, contentType) => {
  const parsed = new URL(url);
  const host = parsed.host.replace(/[:]/g, "_");
  let pathname = parsed.pathname;
  if (pathname.endsWith("/")) {
    pathname += "index";
  }
  const hasExt = path.extname(pathname);
  if (!hasExt) {
    pathname += guessExt(contentType);
  }
  const hash =
    parsed.search && parsed.search !== "?"
      ? createHash("sha1").update(parsed.search).digest("hex").slice(0, 8)
      : "";
  const finalPath = hash ? `${pathname}.${hash}` : pathname;
  const localPath = path.join("assets", host, finalPath.replace(/^\//, ""));
  return localPath;
};

if (captureAssets) {
  page.on("response", async (response) => {
    try {
      const url = response.url();
      if (!url.startsWith("http")) {
        return;
      }
      const headers = response.headers();
      const contentType = headers["content-type"] || "";
      const isAllowed =
        contentType.includes("text/css") ||
        contentType.includes("javascript") ||
        contentType.includes("font/") ||
        contentType.includes("image/") ||
        contentType.includes("audio/") ||
        contentType.includes("video/") ||
        contentType.includes("application/json") ||
        contentType.includes("application/manifest+json") ||
        contentType.includes("application/ld+json") ||
        contentType.includes("text/plain");
      if (!isAllowed) {
        return;
      }
      const lengthHeader = headers["content-length"];
      if (lengthHeader && Number(lengthHeader) > maxAssetBytes) {
        return;
      }
      const localPath = urlToLocalPath(url, contentType);
      if (assetMap.has(url)) {
        return;
      }
      assetMap.set(url, localPath);
      const fullPath = path.join(outDir, localPath);
      await ensureDir(path.dirname(fullPath));
      const body = await response.body();
      if (body.length > maxAssetBytes) {
        return;
      }
      await writeFile(fullPath, body);
    } catch (err) {
      console.warn("asset capture failed:", err.message);
    }
  });
}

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

const extracted = await page.evaluate(() => {
  const wrapper = document.querySelector("body > div[vaul-drawer-wrapper]");
  const root = wrapper || document.body;
  const isBody = root === document.body;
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
    html: isBody ? clone.innerHTML : clone.outerHTML,
  };
});

let styles = "";
let pageHtml = "";

if (includeCss) {
  const html = await page.content();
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
  styles = cssContents.join("\n\n");
  pageHtml = html;
}

await browser.close();

await writeFile(path.join(outDir, "content.html"), extracted.html);
if (includeCss) {
  await writeFile(path.join(outDir, "styles.css"), styles);
  await writeFile(path.join(outDir, "page.html"), pageHtml);
}

if (captureAssets) {
  await writeFile(
    path.join(outDir, "asset-map.json"),
    JSON.stringify(Object.fromEntries(assetMap), null, 2)
  );
}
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
