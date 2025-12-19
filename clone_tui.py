#!/usr/bin/env python3
import os
import re
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote

from rich.console import Console
from rich.panel import Panel
from rich.prompt import Confirm, Prompt
from rich.progress import Progress, SpinnerColumn, TextColumn


console = Console()


def normalize_url(raw_url: str) -> str:
    url = raw_url.strip()
    if not url:
        return ""
    if not url.startswith(("http://", "https://")):
        url = f"https://{url}"
    return url


def slug_from_url(url: str) -> str:
    parsed = urlparse(url)
    host = parsed.netloc.replace(":", "_").replace(".", "_")
    return host or "site"


def run_cmd(label: str, cmd: list[str]) -> None:
    with Progress(
        SpinnerColumn(),
        TextColumn(f"[bold cyan]{label}[/]"),
        transient=True,
    ) as progress:
        progress.add_task(label, total=None)
        result = subprocess.run(cmd, check=False)
    if result.returncode != 0:
        raise RuntimeError(f"{label} failed with exit code {result.returncode}.")


def next_image_to_direct(value: str) -> str | None:
    cleaned = value.replace("&amp;", "&")
    parsed = urlparse(cleaned)
    if not parsed.path.endswith("/_next/image") and not parsed.path.endswith("_next/image"):
        return None
    qs = parse_qs(parsed.query)
    if "url" not in qs:
        return None
    target = unquote(qs["url"][0])
    if target.startswith("/"):
        return f"{parsed.scheme}://{parsed.netloc}{target}"
    return target


def rewrite_next_image_urls(html: str) -> str:
    def replace_src(match: re.Match) -> str:
        original = match.group(1)
        updated = next_image_to_direct(original)
        if not updated:
            return match.group(0)
        return f'src="{updated}"'

    html = re.sub(r'src="([^"]+)"', replace_src, html)

    def replace_srcset(match: re.Match) -> str:
        original = match.group(1)
        entries = []
        changed = False
        for part in original.split(","):
            pieces = part.strip().split(" ")
            if not pieces:
                continue
            new_url = next_image_to_direct(pieces[0])
            if new_url:
                pieces[0] = new_url
                changed = True
            entries.append(" ".join(pieces))
        if not changed:
            return match.group(0)
        return f'srcset="{", ".join(entries)}"'

    html = re.sub(r'srcset="([^"]+)"', replace_srcset, html)
    return html


def rewrite_css_urls(css: str, origin: str) -> str:
    def replace_url(match: re.Match) -> str:
        quote = match.group(1) or ""
        path = match.group(2)
        return f"url({quote}{origin}{path}{quote})"

    return re.sub(r"url\((['\"])?(/[^)'\"]+)(['\"])?\)", replace_url, css)


def build_clone(
    url: str,
    snapshot_dir: Path,
    out_dir: Path,
    add_placeholder: bool,
    force_visible: bool,
) -> None:
    meta_path = snapshot_dir / "meta.json"
    content_path = snapshot_dir / "content.html"
    styles_path = snapshot_dir / "styles.css"
    asset_map_path = snapshot_dir / "asset-map.json"

    if not meta_path.exists() or not content_path.exists() or not styles_path.exists():
        raise FileNotFoundError("Snapshot is missing expected files.")

    meta = meta_path.read_text(encoding="utf-8")
    html_class = re.search(r'"htmlClass"\\s*:\\s*"([^"]*)"', meta)
    body_class = re.search(r'"bodyClass"\\s*:\\s*"([^"]*)"', meta)
    html_class_value = html_class.group(1) if html_class else ""
    body_class_value = body_class.group(1) if body_class else ""

    content = content_path.read_text(encoding="utf-8")
    content = rewrite_next_image_urls(content)

    origin = f"{urlparse(url).scheme}://{urlparse(url).netloc}"
    styles = styles_path.read_text(encoding="utf-8")
    styles = rewrite_css_urls(styles, origin)

    asset_map = {}
    if asset_map_path.exists():
        try:
            import json

            asset_map = json.loads(asset_map_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            asset_map = {}

    for original, local_path in asset_map.items():
        content = content.replace(original, local_path)
        styles = styles.replace(original, local_path)

    if asset_map:
        asset_map_out = out_dir / "assets" / "asset-map.json"
        asset_map_out.parent.mkdir(parents=True, exist_ok=True)
        asset_map_out.write_text(
            __import__("json").dumps(asset_map, indent=2),
            encoding="utf-8",
        )

    out_dir.mkdir(parents=True, exist_ok=True)

    extra_class = " clone-force-visible" if force_visible else ""
    index_html = f"""<!doctype html>
<html lang="en" class="{html_class_value}{extra_class}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Website Clone</title>
    <link rel="stylesheet" href="styles.css" />
  </head>
  <body class="{body_class_value}">
{content}
"""

    if add_placeholder:
        index_html += """
    <script>
      const placeholderSrc = "assets/images/placeholder.svg";
      document.querySelectorAll("img").forEach((img) => {
        img.addEventListener(
          "error",
          () => {
            if (img.dataset.fallbackApplied) {
              return;
            }
            img.dataset.fallbackApplied = "true";
            img.removeAttribute("srcset");
            img.src = placeholderSrc;
            if (!img.alt) {
              img.alt = "Placeholder";
            }
          },
          { once: true }
        );
      });
    </script>
"""
    if asset_map:
        index_html += """
    <script>
      const assetMapPromise = fetch("assets/asset-map.json")
        .then((res) => res.json())
        .catch(() => ({}));

      const resolveAsset = (input) =>
        assetMapPromise.then((map) => {
          try {
            const absolute = new URL(input, window.location.origin).toString();
            return map[absolute] || input;
          } catch {
            return input;
          }
        });

      const originalFetch = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof Request ? input.url : input;
        const resolved = await resolveAsset(url);
        if (resolved === url) {
          return originalFetch(input, init);
        }
        if (typeof input === "string") {
          return originalFetch(resolved, init);
        }
        return originalFetch(new Request(resolved, input), init);
      };

      const originalOpen = XMLHttpRequest.prototype.open;
      XMLHttpRequest.prototype.open = function (method, url, ...rest) {
        resolveAsset(url).then((resolved) => {
          originalOpen.call(this, method, resolved, ...rest);
        });
      };
    </script>
"""

    index_html += "  </body>\n</html>\n"

    (out_dir / "index.html").write_text(index_html, encoding="utf-8")
    if force_visible:
        styles += """

/* Clone overrides to prevent hidden-only render states. */
html.clone-force-visible * {
  animation: none !important;
  transition: none !important;
}
html.clone-force-visible body * {
  opacity: 1 !important;
}
html.clone-force-visible [style*="opacity:0"],
html.clone-force-visible [style*="opacity: 0"] {
  opacity: 1 !important;
}
html.clone-force-visible .hidden {
  display: block !important;
  visibility: visible !important;
}
"""

    (out_dir / "styles.css").write_text(styles, encoding="utf-8")

    assets_src = snapshot_dir / "assets"
    if assets_src.exists():
        shutil.copytree(assets_src, out_dir / "assets", dirs_exist_ok=True)

    if add_placeholder:
        placeholder_src = Path("assets/images/placeholder.svg")
        placeholder_dst = out_dir / "assets/images/placeholder.svg"
        placeholder_dst.parent.mkdir(parents=True, exist_ok=True)
        if placeholder_src.exists() and placeholder_src.resolve() != placeholder_dst.resolve():
            shutil.copyfile(placeholder_src, placeholder_dst)


def main() -> None:
    console.print(Panel.fit("Website Clone TUI", style="bold magenta"))

    raw_url = Prompt.ask("Website URL")
    url = normalize_url(raw_url)
    if not url:
        console.print("[red]URL is required.[/red]")
        raise SystemExit(1)

    slug = slug_from_url(url)
    default_out = str(Path("clones") / slug)
    out_dir_input = Prompt.ask("Output directory", default=default_out)
    write_to_root = Confirm.ask(
        "Write output to project root (overwrites index.html/styles.css)?",
        default=False,
    )
    if write_to_root:
        out_dir = Path(".")
    else:
        out_dir = Path(out_dir_input)

    add_placeholder = Confirm.ask(
        "Add placeholder fallback for missing images?",
        default=True,
    )
    force_visible = Confirm.ask(
        "Force visibility (fix blank screens)?",
        default=True,
    )
    capture_assets = Confirm.ask(
        "Capture assets (CSS/JS/fonts/images)?",
        default=True,
    )
    interactive = Confirm.ask(
        "Interactive (headed) mode for CAPTCHA/consent?",
        default=False,
    )
    auto_serve = Confirm.ask(
        "Start a local server after cloning?",
        default=True,
    )
    port = 8000
    if auto_serve:
        port = int(Prompt.ask("Server port", default="8000"))

    snapshot_dir = Path("snapshots") / slug
    snapshot_dir.mkdir(parents=True, exist_ok=True)

    if interactive and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        console.print("[yellow]No display detected; running in headless mode.[/yellow]")
        interactive = False

    if interactive:
        extract_cmd = [
            "node",
            "scripts/extract.mjs",
            "--url",
            url,
            "--out",
            str(snapshot_dir),
            "--include-css",
            "--headed",
            "--pause",
        ]
        if capture_assets:
            extract_cmd.append("--capture-assets")
        run_cmd(
            "Extracting rendered HTML (interactive)",
            extract_cmd,
        )
    else:
        extract_cmd = [
            "node",
            "scripts/extract.mjs",
            "--url",
            url,
            "--out",
            str(snapshot_dir),
            "--include-css",
        ]
        if capture_assets:
            extract_cmd.append("--capture-assets")
        run_cmd(
            "Capturing page snapshot",
            ["node", "scripts/snapshot.mjs", "--url", url, "--out", str(snapshot_dir)],
        )
        run_cmd("Extracting rendered HTML", extract_cmd)

    build_clone(url, snapshot_dir, out_dir, add_placeholder, force_visible)

    console.print(Panel.fit(f"Done. Output written to {out_dir}", style="bold green"))

    if auto_serve:
        console.print("Starting local server...")
        proc = subprocess.Popen(
            ["python3", "-m", "http.server", str(port)],
            cwd=str(out_dir),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        try:
            (out_dir / "server.pid").write_text(str(proc.pid), encoding="utf-8")
        except OSError:
            pass
        console.print(
            Panel.fit(
                f"Open http://localhost:{port}",
                style="bold cyan",
            )
        )
        console.print(f"To stop: `kill $(cat {out_dir}/server.pid)`")


if __name__ == "__main__":
    main()
