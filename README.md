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

## Notes

- The page uses the captured DOM and compiled CSS from the live site.
- Some assets are loaded from `cluely.com` by default.
