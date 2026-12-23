# Run with: python bake_rock_detail.py  (needs numpy + Pillow). Writes rock_detail.png next to it;
# copy that to public/assets/cave/.
# Bakes a tileable rock detail texture: R,G = normal x,y; B = cavity; A = wet streaks.
# One tile covers TILE metres of rock.
import numpy as np
from PIL import Image
N = 1024; TILE = 2.0
rng = np.random.default_rng(7)
u = (np.arange(N) + 0.5) / N
U, V = np.meshgrid(u, u)          # V is down the image = world up/down (flipped later)

def vnoise(cu, cv, seed):
    r = np.random.default_rng(seed).random((cv, cu))
    x = U * cu; y = V * cv
    ix = np.floor(x).astype(int); iy = np.floor(y).astype(int)
    fx = x - ix; fy = y - iy
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
    a = r[iy % cv, ix % cu]; b = r[iy % cv, (ix + 1) % cu]
    c = r[(iy + 1) % cv, ix % cu]; d = r[(iy + 1) % cv, (ix + 1) % cu]
    return (a + (b - a) * fx) * (1 - fy) + (c + (d - c) * fx) * fy
def fbm(c, seed, oct=4, cv=None):
    cv = cv or c
    s = 0; a = 0.5
    for i in range(oct):
        s = s + a * vnoise(c * 2**i, cv * 2**i, seed + i); a *= 0.5
    return s / (1 - 0.5**oct)
def ridge(c, seed, oct=4):
    s = 0; a = 0.5
    for i in range(oct):
        s = s + a * (1 - np.abs(vnoise(c * 2**i, c * 2**i, seed + 10 + i) * 2 - 1)); a *= 0.5
    return s
def cell(cu, cv, seed, wu, wv):
    pts = np.random.default_rng(seed).random((cv, cu, 2))
    x = (U + wu) * cu; y = (V + wv) * cv
    ix = np.floor(x).astype(int); iy = np.floor(y).astype(int)
    d1 = np.full(U.shape, 9.0); d2 = np.full(U.shape, 9.0)
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            jx = ix + ox; jy = iy + oy
            p = pts[jy % cv, jx % cu]
            dx = jx + p[..., 0] - x; dy = jy + p[..., 1] - y
            d = dx * dx + dy * dy
            m = d < d1
            d2 = np.where(m, d1, np.minimum(d2, d)); d1 = np.where(m, d, d1)
    return np.sqrt(d2) - np.sqrt(d1)

# metres-per-tile scales follow the old per-pixel shader
warpu = (fbm(2, 100) - 0.5) * 0.08; warpv = (fbm(2, 200) - 0.5) * 0.08
lumps = fbm(3, 300)                                  # ~1.6 /m
chips = ridge(7, 400)                                # ~3.6 /m
band = np.abs(((V * 6 + (fbm(1, 500, cv=2) - 0.5) * 2.5) % 1.0) - 0.5) * 2      # bedding layers along "up"
strata = np.clip(band / 0.5, 0, 1); strata = strata * strata * (3 - 2 * strata)
crack = cell(3, 5, 600, warpu, warpv)
mask = np.clip((fbm(3, 700) - 0.5) / 0.15, 0, 1)
crackDepth = (1 - np.clip(crack / 0.06, 0, 1)) * mask
grain = vnoise(82, 82, 800) * 0.6 + vnoise(194, 194, 900) * 0.4
H = lumps * 0.035 + chips * 0.085 + strata * 0.025 - crackDepth * 0.025 + grain * 0.0015
cav = np.clip(crackDepth * 0.9 + (1 - strata) * 0.35 + (0.55 - chips) * 0.9 + (0.5 - lumps) * 0.4, 0, 1)
wet = fbm(10, 1000, cv=1)
wet = np.clip((wet - 0.55) / 0.25, 0, 1)
texel = TILE / N
gx = (np.roll(H, -1, 1) - np.roll(H, 1, 1)) / (2 * texel)
gy = (np.roll(H, -1, 0) - np.roll(H, 1, 0)) / (2 * texel)
gy = -gy                                             # image rows go down, texture v goes up
k = 1.3
n = np.stack([-gx * k, -gy * k, np.ones_like(H)], -1)
n /= np.linalg.norm(n, axis=-1, keepdims=True)
img = np.stack([n[..., 0] * 0.5 + 0.5, n[..., 1] * 0.5 + 0.5, cav, wet], -1)
Image.fromarray((img * 255 + 0.5).astype(np.uint8), 'RGBA').save('rock_detail.png')
print('ok', H.min(), H.max(), cav.mean(), wet.mean())
