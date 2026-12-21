"""Hushward app icon: a lantern glowing on a night mountain, mist below. Writes assets/icon/icon.png (1024)
plus Android adaptive foreground/background layers (432 px)."""
import math, os
from PIL import Image, ImageDraw, ImageFilter

S = 1024
OUT = os.path.join(os.path.dirname(__file__), "..", "assets", "icon")


def background(size):
    im = Image.new("RGB", (size, size))
    d = ImageDraw.Draw(im)
    for y in range(size):  # night sky gradient
        t = y / size
        d.line([(0, y), (size, y)], fill=(int(10 + 18 * t), int(14 + 22 * t), int(32 + 30 * t)))
    k = size / S
    # far and near ridges
    far = [(0, 640), (180, 470), (300, 540), (470, 360), (640, 520), (800, 430), (1024, 600), (1024, 1024), (0, 1024)]
    near = [(0, 760), (220, 600), (420, 700), (560, 560), (760, 720), (1024, 640), (1024, 1024), (0, 1024)]
    d.polygon([(x * k, y * k) for x, y in far], fill=(34, 44, 72))
    d.polygon([(x * k, y * k) for x, y in near], fill=(22, 28, 48))
    # snow caps
    d.polygon([(x * k, y * k) for x, y in [(470, 360), (420, 420), (455, 410), (490, 430), (520, 400)]], fill=(150, 165, 200))
    d.polygon([(x * k, y * k) for x, y in [(560, 560), (520, 610), (552, 600), (590, 620), (610, 590)]], fill=(110, 125, 165))
    # mist (the Hush) at the bottom
    mist = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    md = ImageDraw.Draw(mist)
    for i in range(6):
        y = (820 + i * 34) * k
        md.ellipse([(-200 + i * 90) * k, y, (700 + i * 120) * k, y + 120 * k], fill=(150, 175, 230, 40))
    mist = mist.filter(ImageFilter.GaussianBlur(30 * k))
    im = Image.alpha_composite(im.convert("RGBA"), mist)
    return im


def lantern(size, cx, cy, scale):
    lay = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    glow = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for r, a in [(330, 40), (230, 70), (150, 110)]:
        rr = r * scale
        gd.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=(255, 170, 70, a))
    glow = glow.filter(ImageFilter.GaussianBlur(60 * scale))
    lay = Image.alpha_composite(lay, glow)
    d = ImageDraw.Draw(lay)
    s = scale
    # handle ring
    d.ellipse([cx - 50 * s, cy - 250 * s, cx + 50 * s, cy - 150 * s], outline=(225, 215, 200, 255), width=int(16 * s))
    # cap
    d.polygon([(cx - 120 * s, cy - 130 * s), (cx + 120 * s, cy - 130 * s), (cx + 70 * s, cy - 185 * s), (cx - 70 * s, cy - 185 * s)], fill=(225, 215, 200, 255))
    # body frame + glass
    d.rounded_rectangle([cx - 110 * s, cy - 135 * s, cx + 110 * s, cy + 150 * s], radius=int(36 * s), fill=(225, 215, 200, 255))
    d.rounded_rectangle([cx - 80 * s, cy - 105 * s, cx + 80 * s, cy + 120 * s], radius=int(26 * s), fill=(255, 196, 96, 255))
    # flame
    d.ellipse([cx - 34 * s, cy - 40 * s, cx + 34 * s, cy + 70 * s], fill=(255, 245, 210, 255))
    # base
    d.rounded_rectangle([cx - 130 * s, cy + 140 * s, cx + 130 * s, cy + 185 * s], radius=int(14 * s), fill=(205, 195, 180, 255))
    return lay


def main():
    os.makedirs(OUT, exist_ok=True)
    icon = Image.alpha_composite(background(S), lantern(S, 512, 520, 1.15))
    icon.convert("RGB").save(os.path.join(OUT, "icon.png"))
    # Android adaptive icon: 432 px layers, keep the lantern inside the central 66% safe zone
    A = 432
    background(A).convert("RGB").save(os.path.join(OUT, "adaptive_background.png"))
    lantern(A, 216, 224, 0.38).save(os.path.join(OUT, "adaptive_foreground.png"))
    print("icon written to", os.path.abspath(OUT))


if __name__ == "__main__":
    main()
