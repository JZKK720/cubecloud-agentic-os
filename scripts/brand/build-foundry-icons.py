#
# Generates the Cubecloud Foundry brand assets from vector masters.
# Run from repo root:  python scripts/brand/build-foundry-icons.py
#
# THE SYMBOL IS NOT DRAWN HERE. `MARK_SYMBOL` below is a verbatim copy of the
# six symbol paths in the canonical brand pack (`docs/logos/logo.svg/`), which
# is the source of truth per BRANDING_AND_LICENSE.md § 6.1 of AGENTS.md. This
# script only fits, tints, and writes that geometry. Do not "redraw" it: a
# previous revision hand-rolled an isometric cube plus a forge spark, and the
# shipped product icon silently stopped matching the brand pack.
#
# Outputs:
#   agent-desktop/src/renderer/src/assets/cubecloud-mark.svg          (on-light mark, transparent)
#   agent-desktop/src/renderer/src/assets/cubecloud-mark-ondark.svg   (navy-rail variant)
#   agent-desktop/src/renderer/src/assets/cubecloud-wordmark-on-dark.svg  (light-on-dark lockup: PAPER ink + ember)
#   agent-desktop/src/renderer/src/assets/cubecloud-wordmark-on-light.svg (dark-on-light lockup: INK ink + deep ember)
#
# The raster icons are committed separately; regenerate them from app_icon_svg()
# (this script writes it to `.tmp-brand/app-icon.svg`) with:
#
#   magick -background none .tmp-brand/app-icon.svg -resize 512x512 \
#     -depth 8 -colorspace sRGB agent-desktop/build/icon.png
#     then copy build/icon.png over resources/icon.png,
#     src/renderer/public/icon.png and src/renderer/src/assets/icon.png
#
#   icon.ico  — magick <16,24,32,48,64,128,256 renders> build/icon.ico
#   icon.icns — python: icnsutil.IcnsFile().add_media(key, file=...)
#               for icp4/icp5/ic12/ic07/ic13/ic09/ic10
#
import os, subprocess, sys as _sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
AD = os.path.join(ROOT, "agent-desktop")
FONTS = os.path.join(AD, "src", "renderer", "src", "assets", "fonts")
ASSETS = os.path.join(AD, "src", "renderer", "src", "assets")
TMP = os.path.join(ROOT, ".tmp-brand")
os.makedirs(TMP, exist_ok=True)

EMBER = "#FFB020"        # wordmark "FOUNDRY" line, dark background
EMBER_DEEP = "#F5851F"   # wordmark "FOUNDRY" line, light background
INK = "#0F1B2D"          # light-background wordmark ink
PAPER = "#F5F7FB"        # dark-background wordmark ink

# ── THE CANONICAL SYMBOL — copied verbatim from the brand pack ─────────
#
# Source of truth: `docs/logos/logo.svg/512X512 常规.svg`, the six trailing
# paths that form the rounded "cube + plus" symbol (the rest of that file is
# the outlined CUBECLOUD / 智方云 wordmark). These coordinates must not be
# re-drawn or approximated; see the header note.
#
# Native bounds of the six paths: x 0..152.725, y 194..318 (w 152.725, h 124).
MARK_VIEWBOX = (0.0, 194.0, 152.725, 124.0)

# (path data, layer) — layer 0 is the deep blue, layer 1 the light blue.
MARK_SYMBOL = [
    ("M0 215.228C0 203.504 9.48856 194 21.1933 194H53.1514V241.174C53.1514 247.129 "
     "48.3318 251.957 42.3866 251.957H0V215.228Z", 0),
    ("M114.377 215.228C114.377 203.504 104.888 194 93.1837 194H61.2255V231.065H114.377V215.228Z", 1),
    ("M152.725 249.261H102.937V262.739H152.725V249.261Z", 0),
    ("M134.563 280.935L134.563 231.065L121.107 231.065L121.107 280.935L134.563 280.935Z", 0),
    ("M114.377 296.772C114.377 308.496 104.888 318 93.1837 318H61.2255V280.935H114.377V296.772Z", 1),
    ("M0 296.772C0 308.496 9.48856 318 21.1933 318H53.1514V270.826C53.1514 264.871 "
     "48.3318 260.043 42.3866 260.043H0V296.772Z", 0),
]

# Treatment fills. `regular` is the pack's own pair; `on-dark` lifts both
# layers so the symbol still reads against the navy rail.
MARK_FILLS = {
    "regular": ("#3277F6", "#53AFF8"),
    "on-dark": ("#4C8DFF", "#8FBCFF"),
}

def mark_paths(treatment="regular"):
    """Return list of (svg_path_d, fill) for the canonical symbol."""
    deep, light = MARK_FILLS[treatment]
    return [(d, light if layer else deep) for d, layer in MARK_SYMBOL]

def mark_transform(box_size=100.0, padding=0.10):
    """Uniform transform that fits the canonical symbol into a square box."""
    _, _, w, h = MARK_VIEWBOX
    cx, cy = MARK_VIEWBOX[0] + w / 2, MARK_VIEWBOX[1] + h / 2
    target = box_size * (1.0 - 2.0 * padding)
    scale = target / max(w, h)
    return (
        f"translate({box_size / 2:.4f},{box_size / 2:.4f}) "
        f"scale({scale:.6f}) translate({-cx:.4f},{-cy:.4f})"
    )

def mark_svg(size=None, treatment="regular"):
    parts = [f'<path d="{d}" fill="{fill}"/>' for d, fill in mark_paths(treatment)]
    wh = f' width="{size}" height="{size}"' if size else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"{wh} role="img" '
            f'aria-label="Cubecloud Foundry">\n'
            f'  <g transform="{mark_transform()}">\n    '
            + "\n    ".join(parts)
            + "\n  </g>\n</svg>\n")

# ---------------------------------------------------------------- text -> paths
_font_cache = {}
def load_font(name):
    if name not in _font_cache:
        path = os.path.join(FONTS, name)
        tt = TTFont(path)
        _font_cache[name] = (tt, hb.Blob.from_file_path(path))
    return _font_cache[name]

def text_paths(text, font_file, size, tracking=0.0):
    """Return (svg_fragment, advance_width, ascent, descent) with text converted to path outlines."""
    tt, blob = load_font(font_file)
    upem = tt["head"].unitsPerEm
    scale = size / upem
    face = hb.Face(blob)
    font = hb.Font(face)
    hb.ot_font_set_funcs(font)
    buf = hb.Buffer()
    buf.add_str(text)
    buf.guess_segment_properties()
    hb.shape(font, buf, {"kern": True, "liga": True})
    gs = tt.getGlyphSet()
    cmap = tt.getBestCmap()
    out, x = [], 0.0
    asc = tt["hhea"].ascent * scale
    desc = -tt["hhea"].descent * scale
    for info, pos in zip(buf.glyph_infos, buf.glyph_positions):
        gname = tt.getGlyphName(info.codepoint) if hasattr(tt, "getGlyphName") else None
        if gname is None:
            gname = tt.getGlyphOrder()[info.codepoint]
        pen = SVGPathPen(gs)
        gs[gname].draw(pen)
        d = pen.getCommands()
        if d:
            # font coords are y-up; flip to svg y-down and translate to pen origin
            out.append(f'<path transform="translate({x + pos.x_offset*scale:.3f},0) scale({scale:.6f},{-scale:.6f})" d="{d}"/>')
        x += pos.x_advance * scale + tracking
    return "".join(out), x - (tracking if text else 0.0), asc, desc

def mark_group(x, y, size, treatment="regular"):
    """Wrap the canonical symbol in a `<g>` fitted inside a `size` square."""
    bx, by, w, h = MARK_VIEWBOX
    scale = size / max(w, h)
    dx = (size - w * scale) / 2.0
    dy = (size - h * scale) / 2.0
    tf = (
        f"translate({x + dx:.3f},{y + dy:.3f}) scale({scale:.6f}) "
        f"translate({-bx:.3f},{-by:.3f})"
    )
    parts = [f'<path d="{d}" fill="{fill}"/>' for d, fill in mark_paths(treatment)]
    return f'<g transform="{tf}">{"".join(parts)}</g>'

def wordmark_svg(ink, sub):
    """Horizontal lockup: canonical mark + CUBECLOUD / FOUNDRY two-line wordmark."""
    size = 15.0
    track = size * 0.16
    l1, w1, a1, d1 = text_paths("CUBECLOUD", "GoogleSans-Medium.ttf", size, track)
    l2, w2, a2, d2 = text_paths("FOUNDRY", "GoogleSans-Bold.ttf", size, size * 0.34)
    mark_size = 62.0
    text_x = mark_size + 14.0
    base1 = 35.0
    base2 = 64.0
    w = text_x + max(w1, w2) + 14.0
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2f} 84" role="img" aria-label="Cubecloud Foundry">
  {mark_group(4.0, (84.0 - mark_size) / 2.0, mark_size)}
  <g fill="{ink}" transform="translate({text_x:.2f},{base1:.2f})">{l1}</g>
  <g fill="{sub}" transform="translate({text_x:.2f},{base2:.2f})">{l2}</g>
</svg>
''', w

def app_icon_svg():
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="0.5" cy="0.34" r="1.05">
      <stop offset="0" stop-color="#16233A"/>
      <stop offset="0.62" stop-color="#0D1626"/>
      <stop offset="1" stop-color="#070B14"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <rect x="1.5" y="1.5" width="509" height="509" rx="114.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.055" stroke-width="3"/>
  {mark_group(96.0, 176.0, 320.0, "on-dark")}
</svg>
'''

if __name__ == "__main__":
    targets = [
        # The two marks the app renders. The on-dark variant lifts both symbol
        # layers so the mark keeps contrast on the navy rail.
        (ASSETS, "cubecloud-mark.svg", lambda: mark_svg(treatment="regular")),
        (ASSETS, "cubecloud-mark-ondark.svg", lambda: mark_svg(treatment="on-dark")),
    ]
    for directory, name, build in targets:
        with open(os.path.join(directory, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(build())
    for name, ink, sub in (("cubecloud-wordmark-on-dark.svg", PAPER, EMBER), ("cubecloud-wordmark-on-light.svg", INK, EMBER_DEEP)):
        svg, w = wordmark_svg(ink, sub)
        with open(os.path.join(ASSETS, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(svg)
    with open(os.path.join(TMP, "app-icon.svg"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(app_icon_svg())
    print("wordmark width:", w)
    print("wrote mark/wordmark/app-icon sources")

