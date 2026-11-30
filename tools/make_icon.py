"""Draw the OpenCam app icon (rounded square, orange lens) and write OpenCam.icns."""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter


def draw(size: int) -> Image.Image:
    s = size
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    # macOS icon grid: ~10% margin, continuous-corner-ish radius
    m, r = int(s * 0.1), int(s * 0.18)
    bg = Image.new("RGBA", (s, s))
    top, bot = (38, 38, 42), (10, 10, 11)
    for y in range(s):
        t = y / s
        ImageDraw.Draw(bg).line([(0, y), (s, y)], fill=tuple(int(top[i] * (1 - t) + bot[i] * t) for i in range(3)) + (255,))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([m, m, s - m, s - m], r, fill=255)
    shadow = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle([m, m + s * 0.012, s - m, s - m + s * 0.012], r, fill=(0, 0, 0, 120))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(s * 0.015)))
    img.paste(bg, (0, 0), mask)
    d = ImageDraw.Draw(img)
    c, R = s / 2, s * 0.24
    d.ellipse([c - R, c - R, c + R, c + R], fill=(255, 94, 30, 255))                       # orange ring
    R2 = R * 0.72
    d.ellipse([c - R2, c - R2, c + R2, c + R2], fill=(14, 14, 16, 255))                     # lens
    R3 = R * 0.38
    d.ellipse([c - R3, c - R3, c + R3, c + R3], fill=(40, 40, 46, 255))
    g = R * 0.16
    d.ellipse([c - R2 * 0.45 - g, c - R2 * 0.45 - g, c - R2 * 0.45 + g, c - R2 * 0.45 + g], fill=(255, 255, 255, 200))  # glint
    rd = s * 0.035
    d.ellipse([s - m - s * 0.13 - rd, m + s * 0.11 - rd, s - m - s * 0.13 + rd, m + s * 0.11 + rd], fill=(255, 59, 48, 255))  # rec dot
    return img


def main(out: Path):
    with tempfile.TemporaryDirectory() as tmp:
        iconset = Path(tmp) / "OpenCam.iconset"
        iconset.mkdir()
        big = draw(1024)
        for px in (16, 32, 128, 256, 512):
            big.resize((px, px), Image.LANCZOS).save(iconset / f"icon_{px}x{px}.png")
            big.resize((px * 2, px * 2), Image.LANCZOS).save(iconset / f"icon_{px}x{px}@2x.png")
        subprocess.run(["iconutil", "-c", "icns", str(iconset), "-o", str(out)], check=True)
        big.save(out.with_suffix(".png"))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
