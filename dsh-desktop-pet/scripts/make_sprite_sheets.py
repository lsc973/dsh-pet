"""Generate the built-in sprite sheets for the desktop pet themes.

Every preset (sakura, midnight, forest, pixel) gets a 4x3 cat sheet with 12 frames in reading
order:

    0,1   idle        (breathing / blinking, loop)
    2,3   thinking    (head tilt, loop)
    4,5   responding  (talking, loop)
    6,7   working     (typing, loop)
    8,9,10 success    (happy hops, one-shot)
    11    error       (sad, static)

The `pixel` preset is drawn on a coarse grid and upscaled with NEAREST.

Usage:  python scripts/make_sprite_sheets.py [--out <dir>]
        (run from anywhere; the default output is ../assets/builtin/<preset>/cat-sheet.png and
         ../skins-example/example-cat/cat-sheet.png next to this script)
"""
import argparse
import math
import os
import sys

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover
    sys.exit("需要 Pillow：pip install pillow")

CELL = 160
COLS, ROWS = 4, 3
FRAMES = 12

BG = {"sakura": (255, 247, 250, 0), "midnight": (26, 27, 46, 0), "forest": (247, 244, 234, 0), "pixel": (255, 253, 242, 0)}


def leaf(bounds, color, stroke=None, width=2):
    return {"bounds": bounds, "color": color, "stroke": stroke, "width": width}


def cat_palette(preset):
    """Return the drawing palette for one preset."""
    if preset == "sakura":
        return {
            "fur": (246, 226, 232), "fur_dark": (230, 186, 200), "ear": (242, 160, 190),
            "face": (74, 43, 58), "blush": (240, 150, 180), "line": (212, 140, 164),
            "accent": (210, 96, 135), "eye": (74, 43, 58), "white": (255, 255, 255),
            "item": (242, 170, 200), "ground": (241, 215, 226),
        }
    if preset == "midnight":
        return {
            "fur": (60, 66, 120), "fur_dark": (42, 46, 90), "ear": (126, 224, 211),
            "face": (233, 230, 255), "blush": (160, 120, 220), "line": (86, 92, 160),
            "accent": (126, 224, 211), "eye": (126, 224, 211), "white": (240, 240, 255),
            "item": (150, 120, 230), "ground": (52, 54, 82),
        }
    if preset == "forest":
        return {
            "fur": (242, 236, 220), "fur_dark": (216, 204, 176), "ear": (190, 150, 110),
            "face": (37, 53, 40), "blush": (230, 160, 150), "line": (160, 150, 120),
            "accent": (79, 122, 75), "eye": (37, 53, 40), "white": (255, 255, 255),
            "item": (110, 160, 100), "ground": (216, 214, 194),
        }
    # pixel
    return {
        "fur": (255, 253, 242), "fur_dark": (224, 212, 190), "ear": (245, 190, 160),
        "face": (43, 33, 64), "blush": (240, 160, 170), "line": (60, 50, 80),
        "accent": (122, 77, 191), "eye": (43, 33, 64), "white": (255, 255, 255),
        "item": (122, 77, 191), "ground": (207, 195, 224),
    }


def draw_cat(draw, cx, cy, t, state, pal, preset, scale=1.0):
    """Draw one cat at (cx, cy) with pixel-space size scaled by `scale`.

    `t` is a phase (0..1) that drives the per-state motion, `state` is one of the six states.
    Returns the bounding box so tests and docs can describe where the character lives.
    """
    s = scale
    def P(x, y):
        return (cx + x * s, cy + y * s)

    def box(x0, y0, x1, y1):
        a, b = P(x0, y0), P(x1, y1)
        return [min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])]

    bob = 0.0
    tilt = 0.0
    mouth = 0.0
    ear_drop = 0.0
    if state == "idle":
        bob = math.sin(t * math.pi * 2) * 2.0
    elif state == "thinking":
        tilt = math.sin(t * math.pi * 2) * 6.0
        bob = -2.0
    elif state == "responding":
        mouth = abs(math.sin(t * math.pi * 2)) * 4.0
        bob = -1.0
    elif state == "working":
        bob = abs(math.sin(t * math.pi * 2)) * 2.5
    elif state in ("success", "hop"):
        bob = -abs(math.sin(t * math.pi)) * 14.0
    elif state == "error":
        ear_drop = 6.0

    # shadow
    sw = 46 - max(0.0, -bob) * 0.6
    draw.ellipse(box(-sw, 68, sw, 78), fill=pal["ground"])
    y = 8 + bob
    # tail
    draw.arc(box(28, y + 24, 58, y + 62), 270, 60, fill=pal["fur_dark"], width=int(max(2, 7 * s)))
    # ears
    ear_a = P(-27, y - 28 + ear_drop)
    ear_b = P(-12, y - 40 + ear_drop)
    ear_c = P(-8, y - 22 + ear_drop)
    ear_d = P(27, y - 28 + ear_drop)
    ear_e = P(12, y - 40 + ear_drop)
    ear_f = P(8, y - 22 + ear_drop)
    draw.polygon([ear_a, ear_b, ear_c], fill=pal["fur"], outline=pal["line"])
    draw.polygon([ear_d, ear_e, ear_f], fill=pal["fur"], outline=pal["line"])
    draw.polygon([P(-22, y - 27 + ear_drop), P(-14, y - 34 + ear_drop), P(-11, y - 24 + ear_drop)], fill=pal["ear"])
    draw.polygon([P(22, y - 27 + ear_drop), P(14, y - 34 + ear_drop), P(11, y - 24 + ear_drop)], fill=pal["ear"])
    # head
    draw.ellipse(box(-34, y - 26, 34, y + 24), fill=pal["fur"], outline=pal["line"])
    # body
    draw.ellipse(box(-32, y + 18, 32, y + 72), fill=pal["fur"], outline=pal["line"])
    # belly
    draw.ellipse(box(-18, y + 34, 18, y + 68), fill=pal["fur_dark"])
    # paws
    draw.ellipse(box(-26, y + 60, -8, y + 74), fill=pal["fur"], outline=pal["line"])
    draw.ellipse(box(8, y + 60, 26, y + 74), fill=pal["fur"], outline=pal["line"])

    # eyes
    ex = 13 * s
    ey = (y + 2) * s
    fx = cx + tilt * 0.35 * s
    if state == "idle":
        # blink on the second half phase
        if t > 0.72:
            draw.line([(fx - ex - 5 * s, ey), (fx - ex + 5 * s, ey)], fill=pal["eye"], width=int(max(2, 3 * s)))
            draw.line([(fx + ex - 5 * s, ey), (fx + ex + 5 * s, ey)], fill=pal["eye"], width=int(max(2, 3 * s)))
        else:
            for sign in (-1, 1):
                draw.ellipse([fx + sign * ex - 5 * s, ey - 6 * s, fx + sign * ex + 5 * s, ey + 6 * s], fill=pal["eye"])
                draw.ellipse([fx + sign * ex - 3 * s, ey - 4 * s, fx + sign * ex - 1 * s, ey - 1 * s], fill=pal["white"])
    elif state == "success":
        for sign in (-1, 1):
            ax = fx + sign * ex
            draw.arc([ax - 6 * s, ey - 6 * s, ax + 6 * s, ey + 6 * s], 200, 340, fill=pal["eye"], width=int(max(2, 3 * s)))
    elif state == "error":
        for sign in (-1, 1):
            ax = fx + sign * ex
            draw.line([(ax - 5 * s, ey + 3 * s), (ax + 5 * s, ey - 3 * s)], fill=pal["eye"], width=int(max(2, 3 * s)))
        draw.arc(box(-8, y + 12, 8, y + 22), 200, 340, fill=pal["face"], width=int(max(2, 2.5 * s)))
    elif state == "thinking":
        # looking up, eyes shifted
        for sign in (-1, 1):
            ax = fx + sign * ex
            draw.ellipse([ax - 5 * s, ey - 7 * s, ax + 5 * s, ey + 5 * s], fill=pal["eye"])
            draw.ellipse([ax - 2 * s, ey - 5 * s, ax, ey - 2 * s], fill=pal["white"])
    else:
        for sign in (-1, 1):
            ax = fx + sign * ex
            draw.ellipse([ax - 5 * s, ey - 6 * s, ax + 5 * s, ey + 6 * s], fill=pal["eye"])
            draw.ellipse([ax - 3 * s, ey - 4 * s, ax - 1 * s, ey - 1 * s], fill=pal["white"])

    # nose + mouth
    draw.polygon([P(tilt * 0.2 - 3, y + 9), P(tilt * 0.2 + 3, y + 9), P(tilt * 0.2, y + 12)], fill=pal["blush"])
    my = y + 15 + mouth * 0.4
    if state == "responding":
        draw.ellipse(box(-4, my, 4, my + 4 + mouth * 0.5), fill=pal["face"])
    elif state == "success":
        draw.arc(box(-7, y + 12, 7, y + 24), 20, 160, fill=pal["face"], width=int(max(2, 2.5 * s)))
    else:
        draw.arc(box(-6, my - 2, 0, my + 3), 20, 160, fill=pal["face"], width=int(max(1, 2 * s)))
        draw.arc(box(0, my - 2, 6, my + 3), 20, 160, fill=pal["face"], width=int(max(1, 2 * s)))

    # blush
    draw.ellipse(box(-29, y + 8, -18, y + 16), fill=pal["blush"])
    draw.ellipse(box(18, y + 8, 29, y + 16), fill=pal["blush"])
    # whiskers
    for sign in (-1, 1):
        draw.line([P(sign * 30, y + 10), P(sign * 42, y + 6)], fill=pal["line"], width=1)
        draw.line([P(sign * 30, y + 14), P(sign * 42, y + 17)], fill=pal["line"], width=1)

    # state accessories
    if state == "thinking":
        # thought bubble with "…"
        bx, by = cx + 38 * s, cy - 46 * s
        draw.ellipse([bx - 16 * s, by - 10 * s, bx + 16 * s, by + 14 * s], fill=pal["white"], outline=pal["line"])
        for i in range(3):
            draw.ellipse([bx - 10 * s + i * 8 * s, by - 1 * s, bx - 6 * s + i * 8 * s, by + 4 * s], fill=pal["accent"])
        draw.ellipse([cx + 30 * s, cy - 34 * s - 6 * s, cx + 36 * s, cy - 28 * s - 6 * s], fill=pal["white"], outline=pal["line"])
    elif state == "working":
        # tiny keyboard + hands
        kx0, kx1 = cx - 30 * s, cx + 30 * s
        ky = (y + 72) * s * 1.0
        draw.rounded_rectangle([kx0, cy + 46 * s, kx1, cy + 80 * s], radius=int(4 * s), fill=pal["fur_dark"], outline=pal["line"])
        for row in range(2):
            for i in range(6):
                x0 = kx0 + 5 * s + i * 9 * s
                y0 = cy + 51 * s + row * 11 * s
                draw.rectangle([x0, y0, x0 + 6 * s, y0 + 7 * s], fill=pal["white"])
        # typing paws
        off = 3 * s if t > 0.5 else -3 * s
        draw.ellipse([cx - 26 * s, cy + 38 * s, cx - 10 * s + off, cy + 52 * s], fill=pal["fur"], outline=pal["line"])
        draw.ellipse([cx + 10 * s - off, cy + 38 * s, cx + 26 * s, cy + 52 * s], fill=pal["fur"], outline=pal["line"])
    elif state == "responding":
        # speech dots
        for i in range(3):
            r = 3 * s * (1 + 0.4 * math.sin(t * math.pi * 2 + i))
            px, py = cx + (28 + i * 10) * s, cy - 34 * s
            draw.ellipse([px - r, py - r, px + r, py + r], fill=pal["accent"])
    elif state == "success":
        # sparkles
        for i, (sx, sy) in enumerate([(-46, -34), (44, -40), (0, -46)]):
            r = (4 + 2 * math.sin(t * math.pi * 2 + i)) * s
            px, py = cx + sx * s, cy + sy * s
            draw.polygon([(px, py - r * 1.6), (px + r * 0.5, py - r * 0.4), (px + r * 1.6, py), (px + r * 0.5, py + r * 0.4),
                          (px, py + r * 1.6), (px - r * 0.5, py + r * 0.4), (px - r * 1.6, py), (px - r * 0.5, py - r * 0.4)], fill=pal["accent"])
    elif state == "error":
        # little storm cloud
        cx0, cy0 = cx + 30 * s, cy - 44 * s
        draw.ellipse([cx0 - 16 * s, cy0 - 9 * s, cx0 + 2 * s, cy0 + 9 * s], fill=pal["line"])
        draw.ellipse([cx0 - 4 * s, cy0 - 12 * s, cx0 + 16 * s, cy0 + 9 * s], fill=pal["line"])
        draw.line([(cx0 - 2 * s, cy0 + 12 * s), (cx0 - 8 * s, cy0 + 24 * s)], fill=pal["accent"], width=int(max(2, 2.5 * s)))


def render_sheet(preset, out_path):
    """Render the 12 frames into one sheet at out_path. Returns the Pixel image size."""
    pal = cat_palette(preset)
    base = Image.new("RGBA", (CELL * COLS, CELL * ROWS), BG[preset])
    draw = ImageDraw.Draw(base)
    states = [
        ("idle", 0.15), ("idle", 0.95), ("thinking", 0.2), ("thinking", 0.8),
        ("responding", 0.2), ("responding", 0.7), ("working", 0.25), ("working", 0.75),
        ("success", 0.3), ("success", 0.7), ("success", 0.5), ("error", 0.0),
    ]
    for index, (state, t) in enumerate(states):
        col, row = index % COLS, index // COLS
        ox, oy = col * CELL, row * CELL
        cx, cy = ox + CELL // 2, oy + CELL // 2 + 4
        if preset == "pixel":
            # draw on a coarse 40x40 grid then upscale with NEAREST for the chunky look
            coarse = Image.new("RGBA", (40, 40), (0, 0, 0, 0))
            cd = ImageDraw.Draw(coarse)
            cpal = {k: tuple(v[:3]) + (255,) if isinstance(v, tuple) else v for k, v in pal.items()}
            draw_cat(cd, 20, 22, t, state, cpal, preset, scale=0.42)
            coarse = coarse.resize((CELL // 90 * 90, CELL // 90 * 90), Image.NEAREST) if False else coarse.resize((CELL, CELL), Image.NEAREST)
            base.paste(coarse, (ox, oy), coarse)
        else:
            draw_cat(draw, cx, cy, t, state, pal, preset)
    base.save(out_path, "PNG", optimize=True)
    return base.size


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=root)
    args = ap.parse_args()
    presets = ["sakura", "midnight", "forest", "pixel"]
    total = 0
    for preset in presets:
        out_dir = os.path.join(args.out, "assets", "builtin", preset)
        os.makedirs(out_dir, exist_ok=True)
        path = os.path.join(out_dir, "cat-sheet.png")
        size = render_sheet(preset, path)
        print(f"{preset}: {size[0]}x{size[1]} -> {path}")
        total += 1
    # example skin (shipped folder users can copy)
    ex_dir = os.path.join(root, "skins-example", "example-cat")
    os.makedirs(ex_dir, exist_ok=True)
    render_sheet("sakura", os.path.join(ex_dir, "cat-sheet.png"))
    print(f"example skin sheet -> {os.path.join(ex_dir, 'cat-sheet.png')}")
    print(f"done: {total} preset sheets")


if __name__ == "__main__":
    main()
