#!/usr/bin/env python3
"""Generate the N轨绘 app icon (assets/icon.png, icon-512.png, icon.ico)."""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
ASSETS.mkdir(parents=True, exist_ok=True)

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

# pine rounded square
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=222, fill=255)
grad = Image.new("RGBA", (S, S))
gd = ImageDraw.Draw(grad)
for y in range(S):
    t = y / (S - 1)
    r = round(36 + (12 - 36) * t)
    g = round(73 + (29 - 73) * t)
    b = round(61 + (23 - 61) * t)
    gd.line([(0, y), (S, y)], fill=(r, g, b, 255))
img.paste(grad, (0, 0), mask)

# subtle radial highlight at top left
glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
gdr = ImageDraw.Draw(glow)
for i in range(220, 0, -2):
    a = int(20 * (1 - i / 220) ** 2)
    gdr.ellipse([170 - i, 120 - i, 170 + i, 120 + i], fill=(160, 208, 168, a))
glow = glow.filter(ImageFilter.GaussianBlur(60))
img = Image.alpha_composite(img, Image.composite(glow, Image.new("RGBA", (S, S)), mask))

# inner border
overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
od = ImageDraw.Draw(overlay)
od.rounded_rectangle([64, 64, S - 64, S - 64], radius=200, outline=(246, 238, 220, 34), width=6)
img = Image.alpha_composite(img, overlay)

CREAM = (247, 242, 230, 255)
BRASS = (226, 178, 104, 255)
BRASS_LIGHT = (242, 210, 158, 255)


def draw_n(draw, offset=(0, 0), white=CREAM, amber=BRASS):
    ox, oy = offset
    # left and right stems
    draw.rounded_rectangle([272 + ox, 262 + oy, 414 + ox, 742 + oy], radius=54, fill=white)
    draw.rounded_rectangle([610 + ox, 262 + oy, 752 + ox, 742 + oy], radius=54, fill=white)
    # diagonal
    draw.polygon([(272 + ox, 262 + oy), (414 + ox, 262 + oy), (752 + ox, 742 + oy), (610 + ox, 742 + oy)], fill=amber)
    # small highlight edge on diagonal
    draw.polygon([(272 + ox, 262 + oy), (322 + ox, 262 + oy), (660 + ox, 742 + oy), (610 + ox, 742 + oy)], fill=(246, 204, 140, 255))


# N shadow
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
draw_n(ImageDraw.Draw(shadow), offset=(0, 22), white=(0, 0, 0, 130), amber=(0, 0, 0, 130))
shadow = shadow.filter(ImageFilter.GaussianBlur(20))
img = Image.alpha_composite(img, shadow)

letter = Image.new("RGBA", (S, S), (0, 0, 0, 0))
draw_n(ImageDraw.Draw(letter))
img = Image.alpha_composite(img, letter)

# track strip at the bottom: sleepers behind, two rails in front
track = Image.new("RGBA", (S, S), (0, 0, 0, 0))
td = ImageDraw.Draw(track)
# sleeper shadow
for x in range(302, 735, 46):
    td.rounded_rectangle([x - 6, 818, x + 6, 914], radius=6, fill=(0, 0, 0, 70))
track = track.filter(ImageFilter.GaussianBlur(4))
img = Image.alpha_composite(img, track)

track2 = Image.new("RGBA", (S, S), (0, 0, 0, 0))
td2 = ImageDraw.Draw(track2)
for x in range(302, 735, 46):
    td2.rounded_rectangle([x - 5, 820, x + 5, 912], radius=5, fill=(211, 170, 106, 235))
for y in (838, 894):
    td2.rounded_rectangle([280, y - 6, 744, y + 6], radius=6, fill=(248, 240, 222, 245))
# rail shine
for y in (836, 892):
    td2.rounded_rectangle([286, y - 2, 738, y + 2], radius=2, fill=(255, 252, 242, 180))
track2 = track2.filter(ImageFilter.GaussianBlur(0.5))
img = Image.alpha_composite(img, track2)

# save
img.resize((512, 512), Image.Resampling.LANCZOS).save(ASSETS / "icon-512.png")
img.resize((256, 256), Image.Resampling.LANCZOS).save(ASSETS / "icon.png")
img.save(
    ASSETS / "icon.ico",
    format="ICO",
    sizes=[(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48), (64, 64), (128, 128), (256, 256)],
)
print("wrote", ASSETS / "icon.ico", (ASSETS / "icon.ico").stat().st_size, "bytes")
print("wrote", ASSETS / "icon.png", (ASSETS / "icon.png").stat().st_size, "bytes")
