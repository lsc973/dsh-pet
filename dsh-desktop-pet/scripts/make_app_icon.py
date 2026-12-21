"""Render the pet's application icon (window / taskbar / tray).

Draws the same chestnut the pet itself is made of, at every size Windows asks for:

    assets/icon.png       512x512   -> BrowserWindow `icon`, notification icon, docs
    assets/icon.ico       16..256   -> packaged exe / shortcut icon
    assets/tray.png       16x16     -> tray (already shipped, redrawn here for consistency)
    assets/tray@2x.png    32x32     -> high-DPI tray

Usage:  python scripts/make_app_icon.py
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, 'assets')

# Palette of the default chestnut theme.
NUT_LIGHT = (223, 154, 96)
NUT_MID = (184, 112, 62)
NUT_DARK = (153, 88, 53)
NUT_SHADOW = (133, 74, 45)
CREAM = (237, 199, 160)
STEM = (137, 80, 51)
LEAF = (107, 152, 109)
LEAF_DARK = (83, 125, 87)
FACE = (82, 54, 41)
BLUSH = (216, 139, 110)


def draw_chestnut(size):
    """One square RGBA image of the chestnut, scaled to `size`."""
    # Draw on a 512 grid and downsample: keeps every icon crisp at small sizes.
    s = 512
    img = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def p(v):
        return int(round(v * s / 512))

    # leaves + stem
    d.line([(p(300), p(120)), (p(215), p(58))], fill=STEM, width=p(26))
    d.polygon([(p(196), p(46)), (p(310), p(96)), (p(244), p(128))], fill=LEAF)
    d.polygon([(p(300), p(104)), (p(392), p(118)), (p(318), p(156))], fill=LEAF_DARK)

    # nut body: a rounded, slightly tapered drop
    d.ellipse([p(96), p(150), p(416), p(470)], fill=NUT_MID)
    d.ellipse([p(120), p(170), p(392), p(400)], fill=NUT_LIGHT)
    # bottom shading
    d.pieslice([p(96), p(250), p(416), p(470)], start=20, end=160, fill=NUT_DARK)
    # cream muzzle
    d.ellipse([p(150), p(214), p(362), p(330)], fill=CREAM)

    # face
    for cx in (p(214), p(298)):
        d.ellipse([cx - p(15), p(262) - p(19), cx + p(15), p(262) + p(19)], fill=FACE)
        d.ellipse([cx - p(8), p(252) - p(7), cx - p(1), p(252) + p(1)], fill=(255, 242, 218))
    d.arc([p(232), p(282), p(280), p(312)], start=10, end=170, fill=NUT_SHADOW, width=p(8))
    for cx in (p(150), p(362)):
        d.ellipse([cx - p(18), p(300) - p(11), cx + p(18), p(300) + p(11)], fill=BLUSH)
    return img.resize((size, size), Image.LANCZOS)


def main():
    os.makedirs(ASSETS, exist_ok=True)
    icon_512 = draw_chestnut(512)
    icon_512.save(os.path.join(ASSETS, 'icon.png'), 'PNG', optimize=True)

    # Windows .ico: several sizes so Explorer/taskbar pick the right one.
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames = [draw_chestnut(n) for n in sizes]
    frames[-1].save(os.path.join(ASSETS, 'icon.ico'), format='ICO', sizes=[(n, n) for n in sizes])

    draw_chestnut(16).save(os.path.join(ASSETS, 'tray.png'), 'PNG', optimize=True)
    draw_chestnut(32).save(os.path.join(ASSETS, 'tray@2x.png'), 'PNG', optimize=True)
    for name in ('icon.png', 'icon.ico', 'tray.png', 'tray@2x.png'):
        path = os.path.join(ASSETS, name)
        print(f'{name}: {os.path.getsize(path)} bytes')


if __name__ == '__main__':
    main()
