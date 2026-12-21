#!/usr/bin/env python3
"""Bundle the website's connector logos into the app.

Reads ui/public/brands/apps/manifest.json (the set the website's AppLogo
uses first) and writes:
  - ios/GSAM/Assets.xcassets/Brands/brand-<slug>.imageset (dark variant wired
    as the dark appearance; SVG kept as vectors)
  - ios/GSAM/Features/Connectors/BrandLogos.generated.swift (lookup keys:
    slug, normalised provider name and aliases, as app-brand-assets.ts)
  - ios/GSAM/Features/Connectors/LOBE-LICENSE.txt
  - ios/GSAMTests/BrandLogoReferences: each SVG drawn by WebKit at 96 px, which
    ConnectorsTests compares with what iOS draws, so a logo iOS gets wrong fails
    the tests (then add it to RASTERISE).
Needs macOS (WebKit, through svg-to-png.swift).
Run from anywhere: python3 ios/scripts/brand-logos.py
"""
import json
import os
import re
import shutil
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "ui", "public", "brands", "apps")
TESTS = os.path.join(ROOT, "ios", "GSAMTests", "BrandLogoReferences")
RENDERER = os.path.join(ROOT, "ios", "scripts", "svg-to-png.swift")
CATALOG = os.path.join(ROOT, "ios", "GSAM", "Assets.xcassets", "Brands")
SWIFT = os.path.join(ROOT, "ios", "GSAM", "Features", "Connectors", "BrandLogos.generated.swift")
LICENSE = os.path.join(ROOT, "ios", "GSAM", "Features", "Connectors", "LOBE-LICENSE.txt")
INFO = {"author": "xcode", "version": 1}

# Wordmarks cut to their square icon, and a stray width that iOS draws tiny.
# Each pair is (old, new) on the opening <svg> tag.
SQUARE = ('width="116" height="28" viewBox="0 0 116 28"', 'width="28" height="28" viewBox="0 0 28 28"')
SVG_FIXES = {
    "context7.svg": SQUARE,
    "context7-dark.svg": SQUARE,
    "youcom.svg": ('width="83" height="28" viewBox="0 0 83 28"', 'width="28" height="28" viewBox="-2.9 0 28 28"'),
    "youcom-dark.svg": ('width="83" height="28" viewBox="0 0 83 28"', 'width="28" height="28" viewBox="-2.9 0 28 28"'),
    "posthog.svg": ('viewBox="0 0 52 28" role="img" width="256"', 'viewBox="0 0 52 28" role="img" width="52" height="28"'),
}


# SVGs iOS's own renderer draws wrongly, shipped as PNGs drawn by WebKit:
# masks, filters and gradients washed out or missing (the Google set, Asana),
# Zapier loses a letter, and Google's G misreads its packed arc flags.
RASTERISE = {
    "asana.svg", "google-calendar.svg", "google-chat.svg", "google-docs.svg",
    "google-drive.svg", "google-people.svg", "google-sheets.svg", "google-slides.svg",
    "google-workspace-search.svg", "zapier.svg",
}
# The largest tile (connector detail) is 64 pt.
LARGEST_TILE = 64
REFERENCE_SIDE = 96


def svg_size(path):
    """Width and height from the viewBox (or width/height attributes)."""
    tag = re.search(r"<svg[^>]*>", open(path).read()).group(0)
    box = re.search(r'viewBox="([^"]+)"', tag)
    if box:
        _, _, w, h = (float(v) for v in box.group(1).replace(",", " ").split())
    else:
        w, h = (float(re.search(rf'{a}="([0-9.]+)', tag).group(1)) for a in ("width", "height"))
    return w, h


def normalized(value):
    """normalizedProviderKey in ui/src/lib/app-brand-assets.ts."""
    value = value.strip().lower().replace("&", "and")
    return re.sub(r"^-+|-+$", "", re.sub(r"[^a-z0-9]+", "-", value))


def write_json(path, value):
    with open(path, "w") as f:
        json.dump(value, f, indent=2)
        f.write("\n")


def main():
    manifest = json.load(open(os.path.join(SRC, "manifest.json")))
    assert manifest["schemaVersion"] == 1
    shutil.rmtree(CATALOG, ignore_errors=True)
    os.makedirs(CATALOG)
    write_json(os.path.join(CATALOG, "Contents.json"), {"info": INFO})

    shutil.rmtree(TESTS, ignore_errors=True)
    os.makedirs(TESTS)
    renders = []  # (svg, png, width, height), all drawn in one WebKit run
    keys = {}
    for provider in manifest["providers"]:
        slug = provider["slug"]
        asset = f"brand-{slug}"
        folder = os.path.join(CATALOG, f"{asset}.imageset")
        os.makedirs(folder)
        images, vector = [], True
        for field, dark in (("localAsset", False), ("darkAsset", True)):
            if field not in provider:
                continue
            name = os.path.basename(provider[field])
            shutil.copy(os.path.join(SRC, name), os.path.join(folder, name))
            if name in SVG_FIXES:
                old, new = SVG_FIXES[name]
                path = os.path.join(folder, name)
                text = open(path).read()
                assert old in text, f"{name} changed; update SVG_FIXES"
                open(path, "w").write(text.replace(old, new, 1))
            path = os.path.join(folder, name)
            appearance = [{"appearance": "luminosity", "value": "dark"}] if dark else None
            if name.endswith(".svg"):
                reference = f"{asset}{'-dark' if dark else ''}.png"
                renders.append((path, os.path.join(TESTS, reference), REFERENCE_SIDE, REFERENCE_SIDE))
            if name in RASTERISE:
                w, h = svg_size(path)
                fit = LARGEST_TILE / max(w, h)
                stem = name[:-4]
                for scale in (1, 2, 3):
                    png = f"{stem}@{scale}x.png"
                    renders.append((path, os.path.join(folder, png), round(w * fit * scale), round(h * fit * scale)))
                    image = {"filename": png, "idiom": "universal", "scale": f"{scale}x"}
                    if appearance:
                        image["appearances"] = appearance
                    images.append(image)
                vector = False
                continue
            image = {"filename": name, "idiom": "universal"}
            if appearance:
                image["appearances"] = appearance
            images.append(image)
            vector = vector and name.endswith(".svg")
        contents = {"images": images, "info": INFO}
        if vector:
            contents["properties"] = {"preserves-vector-representation": True}
        write_json(os.path.join(folder, "Contents.json"), contents)
        # First provider wins, as the website's `find` does.
        for key in [slug, normalized(provider["provider"])] + [normalized(a) for a in provider.get("aliases", [])]:
            if key:
                keys.setdefault(key, asset)

    args = [str(v) for job in renders for v in job]
    subprocess.run(["swift", RENDERER, *args], check=True)
    # The SVGs drawn as PNGs are not shipped.
    for svg, *_ in renders:
        if os.path.basename(svg) in RASTERISE and os.path.exists(svg):
            os.remove(svg)

    lines = "\n".join(f'        "{k}": "{v}",' for k, v in sorted(keys.items()))
    with open(SWIFT, "w") as f:
        f.write(f"""// Generated by ios/scripts/brand-logos.py from ui/public/brands/apps/manifest.json.
// Do not edit; run the script again to refresh the set.

enum BrandLogos {{
    /// How many brands are bundled.
    static let count = {len(manifest["providers"])}

    /// Lookup key (slug, normalised provider name or alias) to asset name.
    static let assets: [String: String] = [
{lines}
    ]
}}
""")
    shutil.copy(os.path.join(SRC, "LOBE-LICENSE"), LICENSE)
    print(f"{len(manifest['providers'])} brands, {len(keys)} keys")


if __name__ == "__main__":
    main()
