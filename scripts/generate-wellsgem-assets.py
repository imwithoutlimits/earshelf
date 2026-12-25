#!/usr/bin/env python3
"""Regenerate the WellGems logo assets embedded in apps/tapestry/src/wellsgemAssets.ts.

Usage: python3 scripts/generate-wellsgem-assets.py <wellsgem-logo-final.png> [192.png] [512.png]
The logo PNGs cannot be pushed through this repo's text-only channel, so they are stored
as base64 text and decoded into real PNGs by apps/tapestry/vite.config.ts at build time.
The 1200x630 social card is drawn here: dark #160D13, maroon #6B1E3F glow, gold #E8AE3E,
Newsreader headline (downloaded from Google Fonts if not present in /tmp).
"""
import base64, pathlib, sys, urllib.request
from PIL import Image, ImageDraw, ImageFilter, ImageFont

logo_path = sys.argv[1]
logo = Image.open(logo_path).convert('RGB')
variants = {}
for n in (192, 512):
    src = sys.argv[2] if n == 192 and len(sys.argv) > 2 else sys.argv[3] if n == 512 and len(sys.argv) > 3 else None
    variants[f'icons/wellsgem-icon-{n}.png'] = Image.open(src).convert('RGB') if src else logo.resize((n, n), Image.LANCZOS)
    canvas = Image.new('RGB', (n, n), (107, 30, 63))  # maskable: mark at 80% on brand maroon
    inner = int(n * 0.8)
    canvas.paste(logo.resize((inner, inner), Image.LANCZOS), ((n - inner) // 2, (n - inner) // 2))
    variants[f'icons/wellsgem-icon-maskable-{n}.png'] = canvas

for name, url in [('Newsreader', 'https://github.com/google/fonts/raw/main/ofl/newsreader/Newsreader%5Bopsz%2Cwght%5D.ttf'),
                  ('InstrumentSans', 'https://github.com/google/fonts/raw/main/ofl/instrumentsans/InstrumentSans%5Bwdth%2Cwght%5D.ttf')]:
    if not pathlib.Path(f'/tmp/{name}.ttf').exists():
        urllib.request.urlretrieve(url, f'/tmp/{name}.ttf')

def font(path, size, axes):
    f = ImageFont.truetype(path, size)
    try: f.set_variation_by_axes(axes)
    except Exception: pass
    return f

card = Image.new('RGB', (1200, 630), (22, 13, 19))
glow = Image.new('RGB', (1200, 630), (22, 13, 19))
ImageDraw.Draw(glow).ellipse((-260, -190, 620, 820), fill=(107, 30, 63))
card = Image.blend(card, glow.filter(ImageFilter.GaussianBlur(90)), 0.85)
d = ImageDraw.Draw(card)
card.paste(logo.resize((430, 430), Image.LANCZOS), (85, 100))
d.text((590, 150), 'WellGems', font=font('/tmp/Newsreader.ttf', 104, [72, 600]), fill=(232, 174, 62))
d.text((594, 282), 'Return to the text.', font=font('/tmp/Newsreader.ttf', 54, [72, 400]), fill=(240, 230, 227))
d.text((594, 362), 'Find, gather and listen to Scripture.', font=font('/tmp/InstrumentSans.ttf', 33, [100, 400]), fill=(176, 154, 165))
d.line((594, 448, 760, 448), fill=(232, 174, 62), width=3)
d.text((594, 472), 'wellgems.app', font=font('/tmp/InstrumentSans.ttf', 34, [100, 600]), fill=(232, 174, 62))
variants['wellsgem-social-card.png'] = card

import io
lines = ["export const WELLSGEM_ASSETS: Record<string, string> = {"]
for dest, img in variants.items():
    buf = io.BytesIO(); img.save(buf, 'PNG', optimize=True)
    b = base64.b64encode(buf.getvalue()).decode()
    lines.append(f"  '{dest}':")
    lines += [f"    '{b[i:i+100]}' +" for i in range(0, len(b), 100)]
    lines[-1] = lines[-1].rstrip('+') + ','
lines.append('};')
out = pathlib.Path(__file__).parent.parent / 'apps/tapestry/src/wellsgemAssets.ts'
header = out.read_text().split('export const')[0] if out.exists() else ''
out.write_text(header + '\n'.join(lines) + '\n')
print('wrote', out)
