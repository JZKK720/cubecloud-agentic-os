#
# Generates the Cubecloud Foundry brand assets from vector masters.
# Run from repo root:  python scripts/brand/build-foundry-icons.py
#
# Outputs:
#   agent-desktop/src/renderer/src/assets/cubecloud-mark.svg      (dark-UI mark, transparent)
#   agent-desktop/src/renderer/src/assets/cubecloud-wordmark-on-dark.svg  (light-on-dark lockup)
#   agent-desktop/src/renderer/src/assets/cubecloud-wordmark-on-light.svg (dark-on-light lockup)
#   agent-desktop/src/renderer/src/assets/cubecloud-lockup-dark.svg (mark + wordmark on transparent, dark text)
#   agent-desktop/src/renderer/src/assets/icon-app.svg            (squircle master, source of truth for icons)
#   build icon.png / resources icon.png / renderer public icon.png (512)
#   build icon.ico (16,24,32,48,64,128,256)
#   build icon.icns (16,32,128,256,512 + retina variants)
#
import os, sys, math, subprocess, sys as _sys
import uharfbuzz as hb
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
AD = os.path.join(ROOT, "agent-desktop")
FONTS = os.path.join(AD, "src", "renderer", "src", "assets", "fonts")
ASSETS = os.path.join(AD, "src", "renderer", "src", "assets")
TMP = os.path.join(ROOT, ".tmp-brand")
os.makedirs(TMP, exist_ok=True)

BLUE_HI = "#4C8DFF"      # lit face
BLUE = "#3277F6"         # primary brand blue
BLUE_DEEP = "#1E5FD0"    # shaded face
EMBER = "#FFB020"        # forge spark
EMBER_DEEP = "#F5851F"   # spark core
INK = "#0F1B2D"          # light-background wordmark ink
PAPER = "#F5F7FB"        # dark-background wordmark ink

# ---------------------------------------------------------------- mark geometry
# Isometric-ish cube drawn from three rhombi around a shared centre, with a
# forge spark above the top vertex. Coordinates in a 0..100 box.
CX = 50.0
TOP_Y = 20.0      # back (top) vertex of the top rhombus
RISE = 19.0       # vertical offset of side vertices below back vertex
HALF_W = 33.0     # half width of the cube at its widest
WALL = 37.0       # vertical height of the side walls
SIDE_Y = TOP_Y + RISE          # left/right vertices of the top rhombus
FRONT_TOP = TOP_Y + 2 * RISE   # front vertex of the top rhombus
SIDE_BOT = SIDE_Y + WALL       # bottom-back of side walls
FRONT_BOT = FRONT_TOP + WALL   # bottom-front vertex

def mark_paths(tone):
    """Return list of (svg_path_d, fill). tone: 'color' | 'mono'"""
    left   = f"M{CX},{FRONT_TOP} L{CX-HALF_W},{SIDE_Y} L{CX-HALF_W},{SIDE_BOT} L{CX},{FRONT_BOT} Z"
    right  = f"M{CX},{FRONT_TOP} L{CX+HALF_W},{SIDE_Y} L{CX+HALF_W},{SIDE_BOT} L{CX},{FRONT_BOT} Z"
    top    = f"M{CX},{TOP_Y} L{CX+HALF_W},{SIDE_Y} L{CX},{FRONT_TOP} L{CX-HALF_W},{SIDE_Y} Z"
    if tone == "mono":
        return [(top, "currentColor"), (left, "currentColor"), (right, "currentColor")]
    return [(top, BLUE_HI), (left, BLUE), (right, BLUE_DEEP)]

def spark_path():
    """Four-point forge spark centred above the cube's top vertex."""
    cx, cy, r_out, r_in = CX, 10.5, 6.0, 1.45
    p = []
    for i in range(8):
        ang = math.pi / 2 + i * (math.pi / 4)
        r = r_out if i % 2 == 0 else r_in
        # vertical axis stretched for a spark silhouette
        ry = r * (1.55 if i % 2 == 0 else 1.15)
        p.append((cx + r * math.cos(ang), cy - ry * math.sin(ang)))
    return "M" + " L".join(f"{x:.3f},{y:.3f}" for x, y in p) + " Z"

def mark_svg(tone="color", size=None, id_prefix="m"):
    parts = []
    for d, fill in mark_paths(tone):
        parts.append(f'<path d="{d}" fill="{fill}"/>')
    sp = spark_path()
    if tone == "mono":
        parts.append(f'<path d="{sp}" fill="currentColor"/>')
    else:
        parts.append(f'<defs><linearGradient id="{id_prefix}-ember" x1="0" y1="0" x2="0" y2="1">'
                     f'<stop offset="0" stop-color="{EMBER}"/><stop offset="1" stop-color="{EMBER_DEEP}"/>'
                     f'</linearGradient></defs>')
        parts.append(f'<path d="{sp}" fill="url(#{id_prefix}-ember)"/>')
    wh = f' width="{size}" height="{size}"' if size else ''
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"{wh} role="img" '
            f'aria-label="Cubecloud Foundry">\n  ' + "\n  ".join(parts) + '\n</svg>\n')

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

def wordmark_svg(ink, sub):
    """Horizontal lockup: mark + CUBECLOUD / FOUNDRY two-line wordmark."""
    size = 15.0
    track = size * 0.16
    l1, w1, a1, d1 = text_paths("CUBECLOUD", "GoogleSans-Medium.ttf", size, track)
    l2, w2, a2, d2 = text_paths("FOUNDRY", "GoogleSans-Bold.ttf", size, size * 0.34)
    text_x = 100.0
    base1 = 35.0
    base2 = 64.0
    w = text_x + max(w1, w2) + 14.0
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.2f} 84" role="img" aria-label="Cubecloud Foundry">
  <g transform="translate(4,4) scale(0.78)">{mark_inner()}</g>
  <g fill="{ink}" transform="translate({text_x:.2f},{base1:.2f})">{l1}</g>
  <g fill="{sub}" transform="translate({text_x:.2f},{base2:.2f})">{l2}</g>
</svg>
''', w

def mark_inner():
    parts = [f'<path d="{d}" fill="{f}"/>' for d, f in mark_paths("color")]
    parts.append(f'<path d="{spark_path()}" fill="{EMBER}"/>')
    return "".join(parts)

def app_icon_svg():
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <radialGradient id="bg" cx="0.5" cy="0.34" r="1.05">
      <stop offset="0" stop-color="#16233A"/>
      <stop offset="0.62" stop-color="#0D1626"/>
      <stop offset="1" stop-color="#070B14"/>
    </radialGradient>
    <linearGradient id="ember" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="{EMBER}"/><stop offset="1" stop-color="{EMBER_DEEP}"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="116" fill="url(#bg)"/>
  <rect x="1.5" y="1.5" width="509" height="509" rx="114.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.055" stroke-width="3"/>
  <g transform="translate(256,268) scale(3.35) translate(-50,-52)">
    <path d="{mark_paths('color')[0][0]}" fill="{BLUE_HI}"/>
    <path d="{mark_paths('color')[1][0]}" fill="{BLUE}"/>
    <path d="{mark_paths('color')[2][0]}" fill="{BLUE_DEEP}"/>
    <path d="{spark_path()}" fill="url(#ember)"/>
  </g>
</svg>
'''

if __name__ == "__main__":
    with open(os.path.join(ASSETS, "cubecloud-mark.svg"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(mark_svg("color"))
    with open(os.path.join(ASSETS, "cubecloud-mark-mono.svg"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(mark_svg("mono"))
    for name, ink, sub in (("cubecloud-wordmark-on-dark.svg", PAPER, EMBER), ("cubecloud-wordmark-on-light.svg", INK, EMBER_DEEP)):
        svg, w = wordmark_svg(ink, sub)
        with open(os.path.join(ASSETS, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(svg)
    with open(os.path.join(TMP, "app-icon.svg"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write(app_icon_svg())
    print("wordmark width:", w)
    print("wrote mark/wordmark/app-icon sources")

