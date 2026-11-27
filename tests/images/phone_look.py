# Makes a clean render look like a phone photo: small tilt, slight blur, grain, JPEG.
import sys, random
from PIL import Image, ImageFilter
src, dst, angle = sys.argv[1], sys.argv[2], float(sys.argv[3])
random.seed(7)
im = Image.open(src).convert("RGB").rotate(angle, expand=True, fillcolor=(70, 60, 50))
im = im.filter(ImageFilter.GaussianBlur(0.8))
px = im.load()
for _ in range(im.width * im.height // 25):
    x, y = random.randrange(im.width), random.randrange(im.height); r, g, b = px[x, y]; d = random.randint(-25, 25)
    px[x, y] = (max(0, min(255, r + d)), max(0, min(255, g + d)), max(0, min(255, b + d)))
im.save(dst, "JPEG", quality=72)
