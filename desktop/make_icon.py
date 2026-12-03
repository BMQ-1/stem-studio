from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
DESKTOP_DIR = ROOT / "desktop"
FRONTEND_PUBLIC = ROOT / "frontend" / "public"

S = 1024
PAD = 64
RAD = 220


def render_fader_icon(size: int = S, compact: bool = False) -> Image.Image:
    """Render a transparent-background Hardware Split Fader squircle icon."""
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))

    # Subtle outer drop shadow inside transparent canvas
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([PAD, PAD + 14, S - PAD, S - PAD + 14], radius=RAD, fill=(0, 0, 0, 120))
    shadow = shadow.filter(ImageFilter.GaussianBlur(18))
    img = Image.alpha_composite(img, shadow)

    draw = ImageDraw.Draw(img)

    # Matte anodized charcoal-black body + hairline machined rim
    draw.rounded_rectangle(
        [PAD, PAD, S - PAD, S - PAD],
        radius=RAD,
        fill=(20, 20, 24, 255),
        outline=(74, 74, 84, 255),
        width=8 if compact else 4,
    )
    draw.rounded_rectangle(
        [PAD + 6, PAD + 6, S - PAD - 6, S - PAD - 6],
        radius=RAD - 5,
        outline=(34, 34, 40, 255),
        width=3,
    )

    track_top = 240
    track_bot = S - 240
    lcx = S // 2 - 148
    rcx = S // 2 + 148
    slot_w = 34 if compact else 24

    for cx in (lcx, rcx):
        if not compact:
            for i in range(9):
                ty = int(track_top + i * (track_bot - track_top) / 8)
                tlen = 34 if i % 4 == 0 else 20
                col = (108, 108, 120, 255) if i % 4 == 0 else (66, 66, 76, 255)
                draw.line([(cx - 84, ty), (cx - 84 + tlen, ty)], fill=col, width=4)
                draw.line([(cx + 84 - tlen, ty), (cx + 84, ty)], fill=col, width=4)

        draw.rounded_rectangle(
            [cx - slot_w // 2, track_top - 8, cx + slot_w // 2, track_bot + 8],
            radius=slot_w // 2,
            fill=(7, 7, 9, 255),
            outline=(48, 48, 56, 255),
            width=3,
        )

    def draw_cap(cx: int, cy: int, outer_col, inner_col, line_col, outline_col):
        nonlocal img, draw
        cw = 148 if compact else 128
        ch = 186 if compact else 168
        x0, y0, x1, y1 = cx - cw // 2, cy - ch // 2, cx + cw // 2, cy + ch // 2

        cap_sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        cd = ImageDraw.Draw(cap_sh)
        cd.rounded_rectangle([x0, y0 + 12, x1, y1 + 12], radius=22, fill=(0, 0, 0, 150))
        cap_sh = cap_sh.filter(ImageFilter.GaussianBlur(12))
        img = Image.alpha_composite(img, cap_sh)
        draw = ImageDraw.Draw(img)

        draw.rounded_rectangle([x0, y0, x1, y1], radius=22, fill=outer_col, outline=outline_col, width=4)
        draw.rounded_rectangle([x0 + 8, y0 + 14, x1 - 8, y1 - 14], radius=14, fill=inner_col)
        lh = 8 if compact else 6
        draw.rectangle([x0 + 16, cy - lh, x1 - 16, cy + lh], fill=line_col)

    # Left: studio amber high | Right: brushed titanium low
    draw_cap(lcx, 368, (245, 140, 20, 255), (217, 119, 6, 255), (255, 248, 232, 255), (255, 192, 92, 255))
    draw_cap(rcx, 656, (206, 210, 218, 255), (168, 173, 182, 255), (20, 20, 24, 255), (236, 239, 245, 255))

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    DESKTOP_DIR.mkdir(parents=True, exist_ok=True)
    FRONTEND_PUBLIC.mkdir(parents=True, exist_ok=True)

    master = render_fader_icon(512, compact=False)
    master.save(DESKTOP_DIR / "stem_studio.png", format="PNG")

    web_icon = render_fader_icon(256, compact=False)
    web_icon.save(FRONTEND_PUBLIC / "icon.png", format="PNG")

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    # Use bolder compact proportions for <= 32px so small taskbar/tray icons stay razor-sharp
    ico_frames = [render_fader_icon(sz, compact=(sz <= 32)) for sz in ico_sizes]
    ico_frames[-1].save(
        DESKTOP_DIR / "stem_studio.ico",
        format="ICO",
        append_images=ico_frames[:-1],
    )
    print(f"Generated {DESKTOP_DIR / 'stem_studio.ico'} with sizes {ico_sizes}")


if __name__ == "__main__":
    main()
