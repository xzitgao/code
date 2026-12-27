"""PDF变身 图标生成：深靛蓝渐变圆角底 + 行楷「念」字"""
from PIL import Image, ImageDraw, ImageFilter, ImageFont
import os

S = 2048          # 超采样画布
OUT = 1024        # 最终尺寸
RADIUS = int(S * 0.225)
FONT_PATH = r"C:\Windows\Fonts\STXINGKA.TTF"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICON_DIR = os.path.join(ROOT, "src-tauri", "icons")
ASSET_DIR = os.path.join(ROOT, "src", "assets")


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def diagonal_gradient(size, c1, c2, c3):
    """左上到右下的三段对角渐变"""
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x / size * 0.55 + y / size * 0.45)
            if t < 0.55:
                color = lerp(c1, c2, t / 0.55)
            else:
                color = lerp(c2, c3, (t - 0.55) / 0.45)
            px[x, y] = color
    return img


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    d = ImageDraw.Draw(mask)
    d.rounded_rectangle([0, 0, size - 1, size - 1], radius=radius, fill=255)
    return mask


def main():
    base = diagonal_gradient(S, (92, 78, 240), (108, 62, 214), (38, 34, 104)).convert("RGBA")

    # 左上角柔光
    glow = Image.new("L", (S, S), 0)
    gd = ImageDraw.Draw(glow)
    gd.ellipse([-S * 0.35, -S * 0.45, S * 0.85, S * 0.55], fill=90)
    glow = glow.filter(ImageFilter.GaussianBlur(S * 0.12))
    light = Image.new("RGBA", (S, S), (255, 255, 255, 0))
    light.putalpha(glow)
    base = Image.alpha_composite(base, light)

    # 右下角压暗，增加层次
    shade = Image.new("L", (S, S), 0)
    sd = ImageDraw.Draw(shade)
    sd.ellipse([S * 0.45, S * 0.5, S * 1.35, S * 1.4], fill=110)
    shade = shade.filter(ImageFilter.GaussianBlur(S * 0.15))
    dark = Image.new("RGBA", (S, S), (20, 16, 60, 0))
    dark.putalpha(shade)
    base = Image.alpha_composite(base, dark)

    # 圆角裁切
    base.putalpha(rounded_mask(S, RADIUS))

    # 字
    size = int(S * 0.66)
    font = ImageFont.truetype(FONT_PATH, size)
    text = "念"
    stroke = int(S * 0.006)
    tmp = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    td = ImageDraw.Draw(tmp)
    box = td.textbbox((0, 0), text, font=font)
    tw, th = box[2] - box[0], box[3] - box[1]
    tx = (S - tw) / 2 - box[0]
    ty = (S - th) / 2 - box[1] - S * 0.015

    # 外发光
    halo = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(halo).text((tx, ty), text, font=font, fill=(210, 214, 255, 150), stroke_width=stroke, stroke_fill=(210, 214, 255, 150))
    halo = halo.filter(ImageFilter.GaussianBlur(S * 0.022))
    base = Image.alpha_composite(base, halo)

    # 字身：白到淡紫的竖向渐变
    glyph_mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(glyph_mask).text((tx, ty), text, font=font, fill=255, stroke_width=stroke, stroke_fill=255)
    grad = Image.new("RGBA", (S, S))
    gp = grad.load()
    top = (255, 255, 255)
    bottom = (222, 218, 255)
    for y in range(S):
        c = lerp(top, bottom, min(1.0, max(0.0, (y - ty) / max(1, th))))
        for x in range(S):
            gp[x, y] = (c[0], c[1], c[2], 255)
    base = Image.composite(grad, base, glyph_mask)

    # 轻微投影，让字浮起来
    shadow = glyph_mask.filter(ImageFilter.GaussianBlur(S * 0.012))
    shadow_layer = Image.new("RGBA", (S, S), (16, 12, 48, 0))
    shadow_layer.putalpha(shadow.point(lambda v: int(v * 0.45)))
    base = Image.alpha_composite(shadow_layer, base)
    base = Image.composite(grad, base, glyph_mask)

    icon = base.resize((OUT, OUT), Image.LANCZOS)

    os.makedirs(ICON_DIR, exist_ok=True)
    os.makedirs(ASSET_DIR, exist_ok=True)

    icon.save(os.path.join(ICON_DIR, "icon.png"))
    icon.save(os.path.join(ASSET_DIR, "logo.png"))
    for size_px, name in [(32, "32x32.png"), (128, "128x128.png"), (256, "128x128@2x.png")]:
        icon.resize((size_px, size_px), Image.LANCZOS).save(os.path.join(ICON_DIR, name))
    icon.resize((256, 256), Image.LANCZOS).save(os.path.join(ROOT, "release", "图标-预览.png"))
    icon.save(
        os.path.join(ICON_DIR, "icon.ico"),
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )
    print("icon ok", os.path.join(ICON_DIR, "icon.ico"))


if __name__ == "__main__":
    main()
