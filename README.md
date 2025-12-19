# websiteclone

Static clone of https://cluely.com/ captured via a headless browser render.

## How to run locally

1. Start a local server:
   ```bash
   python3 -m http.server
   ```
2. Open in your browser:
   ```
   http://localhost:8000
   ```

## Regenerate the snapshot (optional)

```bash
node scripts/snapshot.mjs
node scripts/extract.mjs
```

## Clone another site (TUI)

1. Install Python deps:
   ```bash
   python3 -m pip install -r requirements.txt
   ```
2. Run the TUI:
   ```bash
   python3 clone_tui.py
   ```

The TUI captures a rendered snapshot with Playwright, extracts the DOM, rewrites
Next.js image URLs to direct assets, and writes `index.html` + `styles.css` into
your chosen output directory.

If a site shows a blank screen due to CAPTCHA or consent gates, use the
interactive mode when prompted so you can complete the challenge in a visible
browser window, then press Enter to capture.

If a site uses bundled assets (e.g. Astro with `/_astro/...`), enable “Capture
assets” so JS/CSS/fonts/images are saved locally and referenced from the clone.

Asset capture also mirrors JSON endpoints and rewrites `fetch`/XHR calls to use
the captured responses when available.

If you have not installed Playwright browsers yet:
```bash
npx playwright install chromium
```

## Notes

- The page uses the captured DOM and compiled CSS from the live site.
- Some assets are loaded from `cluely.com` by default.
