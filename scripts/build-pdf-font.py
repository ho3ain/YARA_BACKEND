#!/usr/bin/env python3
"""Build the PDF-specific Estedad font used by the progress exporter.

The upstream Estedad TTF intentionally leaves many Arabic presentation-form
glyphs empty: a real OpenType shaper is expected to start from the base
letters, apply GSUB (often decomposing a letter into a stem plus zero-width
marks), and position those marks with GPOS.  The backend's dependency-free
PDF writer deliberately implements only cmap -> GID text output, so those
presentation codepoints would otherwise paint nothing.

This maintainer script uses HarfBuzz once, at font-build time, to shape each
relevant letter in isolated/final/initial/medial contexts and materialises
the resulting glyph sequence as a TrueType composite in the corresponding
previously-empty presentation-form glyph.  No outlines are redrawn; every
component is an existing Estedad glyph placed at HarfBuzz's own offsets.

Requirements (maintainer machine only; not a server dependency):
    pip install fonttools uharfbuzz

Example:
    python3 scripts/build-pdf-font.py
"""

from __future__ import annotations

import argparse
import unicodedata
from pathlib import Path

import uharfbuzz as hb
from fontTools.pens.boundsPen import BoundsPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._g_l_y_f import Glyph, GlyphComponent

# Letters the renderer's rtl-text.ts can emit.  Keep this list aligned with
# LETTER_FORMS in src/modules/progress/pdf/rtl-text.ts.
BASES = [
    0x0621, 0x0622, 0x0623, 0x0624, 0x0625, 0x0626, 0x0627, 0x0628,
    0x0629, 0x062A, 0x062B, 0x062C, 0x062D, 0x062E, 0x062F, 0x0630,
    0x0631, 0x0632, 0x0633, 0x0634, 0x0635, 0x0636, 0x0637, 0x0638,
    0x0639, 0x063A, 0x0641, 0x0642, 0x0643, 0x0644, 0x0645, 0x0646,
    0x0647, 0x0648, 0x0649, 0x064A, 0x0671, 0x067E, 0x0686, 0x0698,
    0x06A9, 0x06AF, 0x06C0, 0x06CC, 0x06D2,
]

RIGHT_JOINING = {
    0x0622, 0x0623, 0x0624, 0x0625, 0x0627, 0x0629, 0x062F, 0x0630,
    0x0631, 0x0632, 0x0648, 0x0649, 0x0671, 0x0698, 0x06C0, 0x06D2,
}
NON_JOINING = {0x0621}
BEH = "\u0628"


def presentation_forms() -> dict[int, dict[str, int]]:
    forms: dict[int, dict[str, int]] = {}
    for codepoint in list(range(0xFB50, 0xFE00)) + list(range(0xFE70, 0xFF00)):
        decomposition = unicodedata.decomposition(chr(codepoint)).split()
        if len(decomposition) != 2:
            continue
        kind, base = decomposition
        if kind in {"<isolated>", "<final>", "<initial>", "<medial>"}:
            forms.setdefault(int(base, 16), {})[kind.strip("<>")] = codepoint
    return forms


def context_for(base: int, form: str) -> tuple[str, int] | None:
    char = chr(base)
    if form == "isolated":
        return char, 0
    if base in NON_JOINING:
        return None
    if form == "final":
        return BEH + char, 1
    if base in RIGHT_JOINING:
        return None
    if form == "initial":
        return char + BEH, 0
    if form == "medial":
        return BEH + char + BEH, 1
    return None


def has_ink(glyph_set, glyph_name: str) -> bool:
    pen = BoundsPen(glyph_set)
    glyph_set[glyph_name].draw(pen)
    return pen.bounds is not None


def shape_cluster(hb_font, text: str, target_index: int):
    buffer = hb.Buffer()
    buffer.add_str(text)
    buffer.direction = "rtl"
    buffer.script = "Arab"
    buffer.language = "fa"
    hb.shape(hb_font, buffer)
    # uharfbuzz's add_str reports clusters as codepoint indices.
    return [
        (info.codepoint, pos.x_advance, pos.y_advance, pos.x_offset, pos.y_offset)
        for info, pos in zip(buffer.glyph_infos, buffer.glyph_positions)
        if info.cluster == target_index
    ]


def set_name(font: TTFont, name_id: int, value: str) -> None:
    # Windows Unicode + legacy Macintosh records.
    font["name"].setName(value, name_id, 3, 1, 0x409)
    font["name"].setName(value, name_id, 1, 0, 0)


def build(source: Path, output: Path) -> int:
    forms = presentation_forms()
    font = TTFont(source)
    glyph_order = font.getGlyphOrder()
    glyf = font["glyf"]
    cmap = font.getBestCmap()
    glyph_set = font.getGlyphSet()
    hmtx = font["hmtx"]

    hb_font = hb.Font(hb.Face(source.read_bytes()))
    upem = font["head"].unitsPerEm
    hb_font.scale = (upem, upem)

    patched: list[str] = []
    for base in BASES:
        for form in ("isolated", "final", "initial", "medial"):
            context = context_for(base, form)
            if context is None:
                continue
            codepoint = forms.get(base, {}).get(form)
            if codepoint is None or codepoint not in cmap:
                continue

            glyph_name = cmap[codepoint]
            if has_ink(glyph_set, glyph_name):
                continue

            text, target_index = context
            sequence = shape_cluster(hb_font, text, target_index)
            if not sequence:
                raise RuntimeError(
                    f"HarfBuzz returned no glyphs for U+{base:04X} {form}"
                )
            if any(glyph_order[gid] == glyph_name for gid, *_ in sequence):
                raise RuntimeError(
                    f"Refusing a self-referential glyph for U+{base:04X} {form}"
                )

            glyph = Glyph()
            glyph.numberOfContours = -1
            glyph.components = []
            cursor = 0
            for gid, x_advance, _y_advance, x_offset, y_offset in sequence:
                component = GlyphComponent()
                component.glyphName = glyph_order[gid]
                component.x = cursor + x_offset
                component.y = y_offset
                # ARGS_ARE_WORDS | ARGS_ARE_XY_VALUES.
                component.flags = 0x0001 | 0x0002
                glyph.components.append(component)
                cursor += x_advance

            glyf[glyph_name] = glyph
            glyph.recalcBounds(glyf)
            hmtx[glyph_name] = (cursor, glyph.xMin)
            patched.append(glyph_name)

    # Mark the derived PDF build without changing the visible family.
    set_name(font, 3, "Estedad-Regular-PDFForms")
    set_name(font, 4, "Estedad Regular PDF Forms")
    set_name(font, 6, "Estedad-Regular-PDFForms")
    if "DSIG" in font:
        del font["DSIG"]

    output.parent.mkdir(parents=True, exist_ok=True)
    font.save(output)

    # Verify from the bytes on disk: every presentation form the renderer can
    # select for these letters must now contain visible outlines.
    check = TTFont(output)
    check_cmap = check.getBestCmap()
    check_glyphs = check.getGlyphSet()
    missing = []
    for base in BASES:
        for form in ("isolated", "final", "initial", "medial"):
            if context_for(base, form) is None:
                continue
            codepoint = forms.get(base, {}).get(form)
            if codepoint is None or codepoint not in check_cmap:
                continue
            glyph_name = check_cmap[codepoint]
            if not has_ink(check_glyphs, glyph_name):
                missing.append(f"U+{codepoint:04X} {glyph_name}")
    if missing:
        raise RuntimeError("Presentation glyphs still empty: " + ", ".join(missing))

    return len(patched)


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--input",
        type=Path,
        default=root / "assets/fonts/Estedad-Regular.ttf",
        help="Pristine upstream Estedad-Regular.ttf",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=root / "assets/fonts/Estedad-Regular-pdf.ttf",
        help="Derived PDF font to write",
    )
    args = parser.parse_args()
    count = build(args.input, args.output)
    print(f"Materialised {count} presentation glyphs -> {args.output}")


if __name__ == "__main__":
    main()
