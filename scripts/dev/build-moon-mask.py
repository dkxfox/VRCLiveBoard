"""Generate the small alpha/luminance mask used by the Moonlight background.

Source (user-provided, original): docs/FEATURES/assets/FullMoon2010.jpg
Photo: "FullMoon2010.jpg" by Gregory H. Revera, CC BY-SA 3.0, via Wikimedia Commons.
Output: src/web/public/agc-moon-mask.png (RGBA, white + lunar luminance-shaped alpha).
The mask is used only as the clip/brightness envelope for the AGC code moon.
"""
from pathlib import Path
from PIL import Image, ImageFilter
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'docs' / 'FEATURES' / 'assets' / 'FullMoon2010.jpg'
DST = ROOT / 'src' / 'web' / 'public' / 'agc-moon-mask.png'
SIZE = 512

im = Image.open(SRC).convert('RGB')
w, h = im.size
# The moon centre in FullMoon2010.jpg is close to (1291, 1248); 2200px includes margin and stays inside the image.
half = 1100
cx, cy = 1291, 1248
crop = im.crop((cx - half, cy - half, cx + half, cy + half)).resize((SIZE, SIZE), Image.Resampling.LANCZOS)
arr = np.asarray(crop).astype(np.float32)
lum = 0.2126 * arr[:, :, 0] + 0.7152 * arr[:, :, 1] + 0.0722 * arr[:, :, 2]

# Shape: threshold the black sky, close tiny gaps, soften edge for antialiasing.
shape = Image.fromarray(((lum > 6.0) * 255).astype(np.uint8), 'L')
shape = shape.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5)).filter(ImageFilter.GaussianBlur(0.72))
shape_a = np.asarray(shape).astype(np.float32) / 255.0

# Stronger code-only tone: dark maria keep only a faint floor of code; bright highlands/rays
# become almost white glyphs. There is no photo wash in fx.js, so these glyph alphas ARE the moon.
texture = np.clip((lum - 30.0) / (185.0 - 30.0), 0.0, 1.0) ** 1.15
alpha = np.clip(shape_a * (0.05 + 0.95 * texture), 0.0, 1.0)

rgba = np.zeros((SIZE, SIZE, 4), dtype=np.uint8)
rgba[:, :, :3] = 255
rgba[:, :, 3] = np.round(alpha * 255.0).astype(np.uint8)
Image.fromarray(rgba, 'RGBA').save(DST, optimize=True)
print('moon mask', DST, 'bytes', DST.stat().st_size, 'alpha>0', int((rgba[:, :, 3] > 0).sum()), 'max', int(rgba[:, :, 3].max()))
