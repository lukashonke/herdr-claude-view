#!/usr/bin/env python3
"""Builds assets/fonts/GeistMono-{Regular,Medium}.ttf: Geist Mono plus the symbols terminal
programs draw that it lacks (Claude Code's ⏺ ⎿ ✻ ⏵⏵ ⏸, check marks, stars, ❯, ⚠ ...).

React Native on Android takes one font per Text, and a glyph missing from it falls back to a
proportional system font, which breaks the Screen view's columns (or shows a box). So the
glyphs go into the mono font itself, each one cell (600 units) wide:
  - from DejaVu Sans Mono 2.37 (Bitstream Vera license, see source/DejaVu-LICENSE.txt), scaled
    from its 1233-unit cell to Geist Mono's 600;
  - ⎿ ⎯ ⏺ reuse Geist Mono's own └ ─ ●, so they join its box drawing;
  - ⏸ and ⧉ are drawn here.
Geist Mono is under the SIL OFL 1.1 without a reserved font name (see OFL.txt).

Usage: python3 scripts/build-mono-fonts.py [path/to/DejaVuSansMono.ttf]
Without a path it downloads the DejaVu 2.37 release. Needs fontTools (pip install fonttools).
"""
import io
import sys
import tarfile
import urllib.request
from pathlib import Path

from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent.parent / "assets" / "fonts"
DEJAVU_URL = "https://github.com/dejavu-fonts/dejavu-fonts/releases/download/version_2_37/dejavu-fonts-ttf-2.37.tar.bz2"
CELL = 600

FROM_DEJAVU = "✻✓✗✔✘⌘◯◉✶✳✢❯⚠✱▸▾"
# Same look as one DejaVu glyph: ⏵ is drawn as DejaVu's ▶.
DEJAVU_AS = {"⏵": "▶"}
# Same glyph as one Geist Mono already has.
GEIST_AS = {"⎿": "└", "⎯": "─", "⏺": "●"}


def dejavu() -> TTFont:
    if len(sys.argv) > 1:
        return TTFont(sys.argv[1])
    data = urllib.request.urlopen(DEJAVU_URL).read()
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:bz2") as tar:
        member = tar.extractfile("dejavu-fonts-ttf-2.37/ttf/DejaVuSansMono.ttf")
        return TTFont(io.BytesIO(member.read()))


def rect(pen, x0, y0, x1, y1):
    """A filled rectangle, clockwise (TrueType outer contour)."""
    pen.moveTo((x0, y0))
    pen.lineTo((x0, y1))
    pen.lineTo((x1, y1))
    pen.lineTo((x1, y0))
    pen.closePath()


def ring(pen, x0, y0, x1, y1, w):
    """A square outline `w` thick: outer contour clockwise, inner counter-clockwise."""
    rect(pen, x0, y0, x1, y1)
    pen.moveTo((x0 + w, y0 + w))
    pen.lineTo((x1 - w, y0 + w))
    pen.lineTo((x1 - w, y1 - w))
    pen.lineTo((x0 + w, y1 - w))
    pen.closePath()


def pause(pen, stroke):
    # Two solid bars, like the media pause sign, on the same box as ▶ (about 70-640).
    w = stroke + 16
    rect(pen, 130, 70, 130 + w, 640)
    rect(pen, 470 - w, 70, 470, 640)


def two_squares(pen, stroke):
    # ⧉: two overlapping square outlines, the back one up and to the right.
    ring(pen, 190, 230, 560, 600, stroke - 20)
    ring(pen, 40, 80, 410, 450, stroke - 20)


DRAWN = {"⏸": pause, "⧉": two_squares}


def add(font: TTFont, name: str, glyph, cp: int):
    if name not in font["glyf"].glyphs:
        font["glyf"][name] = glyph
        font["hmtx"][name] = (CELL, glyph.xMin if hasattr(glyph, "xMin") else 0)
        order = font.getGlyphOrder()
        if name not in order:
            font.setGlyphOrder(order + [name])
    for table in font["cmap"].tables:
        if table.isUnicode():
            if cp > 0xFFFF and table.format == 4:
                continue
            table.cmap[cp] = name


def build(src: Path, out: Path, dv: TTFont, stroke: int):
    font = TTFont(src)
    cmap = font.getBestCmap()
    dv_cmap = dv.getBestCmap()
    dv_glyphs = dv.getGlyphSet()
    dv_cell = dv["hmtx"][dv_cmap[ord("a")]][0]
    scale = CELL / dv_cell
    for ch in FROM_DEJAVU + "".join(DEJAVU_AS):
        cp = ord(ch)
        if cp in cmap:
            continue
        source = DEJAVU_AS.get(ch, ch)
        pen = TTGlyphPen(None)
        dv_glyphs[dv_cmap[ord(source)]].draw(TransformPen(pen, (scale, 0, 0, scale, 0, 0)))
        glyph = pen.glyph()
        glyph.recalcBounds(font["glyf"])
        add(font, f"uni{cp:04X}", glyph, cp)
    for ch, same in GEIST_AS.items():
        if ord(ch) not in cmap:
            add(font, cmap[ord(same)], None, ord(ch))
    for ch, draw in DRAWN.items():
        if ord(ch) in cmap:
            continue
        pen = TTGlyphPen(None)
        draw(pen, stroke)
        glyph = pen.glyph()
        glyph.recalcBounds(font["glyf"])
        add(font, f"uni{ord(ch):04X}", glyph, ord(ch))
    # Say in the font what changed (OFL: a Modified Version is marked as such).
    for rec in font["name"].names:
        if rec.nameID == 5:
            rec.string = f"{rec.toUnicode()}; with terminal symbols from DejaVu Sans Mono 2.37 (Herdr Chat)"
    font["maxp"].numGlyphs = len(font.getGlyphOrder())
    font.save(out)
    missing = [c for c in FROM_DEJAVU + "".join(DEJAVU_AS) + "".join(GEIST_AS) + "".join(DRAWN) if ord(c) not in TTFont(out).getBestCmap()]
    if missing:
        raise SystemExit(f"{out.name}: still missing {''.join(missing)}")
    print(f"{out.relative_to(HERE.parent.parent)}: {len(font.getGlyphOrder())} glyphs")


if __name__ == "__main__":
    dv = dejavu()
    build(HERE / "source" / "GeistMono-Regular.ttf", HERE / "GeistMono-Regular.ttf", dv, stroke=84)
    build(HERE / "source" / "GeistMono-Medium.ttf", HERE / "GeistMono-Medium.ttf", dv, stroke=100)
