# Vectorises the AureonCare "A" mark into a clean SVG for G2's Grid (assets/logos/g2-grid-logo.svg).
#
# The mark is cut from src/logo-wide.png, upscaled 4x, split into five colour regions (gold face, gold side,
# teal face, teal shadow, lower wave), each region traced as one smooth shape, and each shape filled with a
# linear gradient fitted to the original pixels by least squares. The result is pure vector (no embedded image).
#
#   python3 -m venv /tmp/vt && /tmp/vt/bin/pip install vtracer pillow numpy scipy scikit-learn
#   cd docs/marketing/review-sites/src && /tmp/vt/bin/python build-grid-svg.py 5
import os
HERE = os.path.dirname(os.path.abspath(__file__)); os.chdir(HERE)
OUT = os.path.join(HERE, '..', 'assets', 'logos', 'g2-grid-logo.svg')
from PIL import Image as _I
_src = _I.open('logo-wide.png').convert('RGBA'); _m = _src.crop((0, 0, 370, 350)); _p = _m.load()
for _x in range(352, 370):
    for _y in range(0, 250): _p[_x, _y] = (0, 0, 0, 0)  # the wordmark's first letter reaches into this corner
_m = _m.crop(_m.getbbox()); _m.resize((_m.width * 4, _m.height * 4), _I.LANCZOS).save('mark-4x.png')
import re, numpy as np, vtracer
from PIL import Image
from sklearn.cluster import KMeans
from scipy import ndimage as ndi

im = Image.open('mark-4x.png').convert('RGBA'); A = np.asarray(im).astype(float); H, W = A.shape[:2]
rgb, alpha = A[..., :3], A[..., 3]
# White/near-white matte fringe from the original background counts as background.
fg = (alpha > 140) & ~((rgb.min(-1) > 235))
fg = ndi.binary_opening(fg, iterations=2); lab, n = ndi.label(fg); sizes = ndi.sum(fg, lab, range(1, n + 1))
fg = np.isin(lab, 1 + np.where(sizes > 2000)[0])
K = int(__import__('sys').argv[1]) if len(__import__('sys').argv) > 1 else 6
pts = rgb[fg]; km = KMeans(K, n_init=6, random_state=1).fit(pts[::7]); lbl = np.full((H, W), -1); lbl[fg] = km.predict(pts)
# Smooth the labels: majority filter so each region has clean edges.
votes = np.stack([ndi.uniform_filter((lbl == k).astype(float), 9) for k in range(K)]); sm = np.argmax(votes, 0); sm[~fg] = -1
yy, xx = np.mgrid[0:H, 0:W]
order = sorted(range(K), key=lambda k: -(sm == k).sum())  # biggest regions first (painted underneath)
pad = 40; side = max(W, H) + 2 * pad; ox, oy = (side - W) / 2, (side - H) / 2
defs, paths = [], []
for idx, k in enumerate(order):
    m = sm == k
    if m.sum() < 1500: continue
    m = ndi.binary_closing(m, iterations=3); m = ndi.binary_fill_holes(m)
    lab2, n2 = ndi.label(m); sz = ndi.sum(m, lab2, range(1, n2 + 1)); m = np.isin(lab2, 1 + np.where(sz > 800)[0])
    if idx > 0: m = ndi.binary_dilation(m, iterations=2)  # overlap neighbours so no hairline gaps
    else: m = ndi.binary_dilation(m, iterations=1)
    m &= ndi.binary_dilation(fg, iterations=2)
    # Linear-gradient fit: rgb ~ a + b*x + c*y over this region (from the unsmoothed pixels of the cluster).
    sel = (lbl == k)
    X = np.c_[np.ones(sel.sum()), xx[sel], yy[sel]]; Y = rgb[sel]
    coef, *_ = np.linalg.lstsq(X, Y, rcond=None)
    g = coef[1:].T  # 3x2: d(rgb)/d(x,y)
    lum = np.array([0.299, 0.587, 0.114]) @ g; nrm = np.linalg.norm(lum)
    d = lum / nrm if nrm > 1e-6 else np.array([1.0, 0.0])
    proj = xx[m] * d[0] + yy[m] * d[1]; p0, p1 = np.percentile(proj, 2), np.percentile(proj, 98)
    cx, cy = xx[m].mean(), yy[m].mean(); base = cx * d[0] + cy * d[1]
    a0 = np.array([cx, cy]) + (p0 - base) * d; a1 = np.array([cx, cy]) + (p1 - base) * d
    col = lambda p: np.clip(coef[0] + coef[1] * p[0] + coef[2] * p[1], 0, 255).astype(int)
    c0, c1 = col(a0), col(a1); hx = lambda c: '#%02x%02x%02x' % tuple(c)
    gid = f'g{idx}'
    defs.append(f'<linearGradient id="{gid}" gradientUnits="userSpaceOnUse" x1="{a0[0]+ox:.0f}" y1="{a0[1]+oy:.0f}" x2="{a1[0]+ox:.0f}" y2="{a1[1]+oy:.0f}"><stop offset="0" stop-color="{hx(c0)}"/><stop offset="1" stop-color="{hx(c1)}"/></linearGradient>')
    # Trace the mask as one smooth black shape.
    mask = Image.fromarray(np.where(m, 0, 255).astype(np.uint8)).convert('RGBA')
    mask = mask.filter(__import__('PIL.ImageFilter', fromlist=['x']).GaussianBlur(2)).point(lambda v: 0 if v < 128 else 255)
    svg = vtracer.Config(clustering='binary', mode='spline', filter_speckle=40, corner_threshold=90, length_threshold=6.0, splice_threshold=60, path_precision=1).convert_bytes(np.asarray(Image.fromarray(np.asarray(mask)[..., 0]).convert('RGB').save('tmpmask.png') or open('tmpmask.png','rb').read()), 'png') if False else vtracer.Config(clustering='binary', mode='spline', filter_speckle=40, corner_threshold=90, length_threshold=6.0, splice_threshold=60, path_precision=1).convert_bytes((mask.convert('RGB').save('tmpmask.png'), open('tmpmask.png', 'rb').read())[1], 'png')
    for d_, tr in re.findall(r'<path d="([^"]+)"[^>]*?(?:transform="translate\(([^)]*)\)")?', svg):
        tx, ty = (map(float, tr.split(',')) if tr else (0, 0))
        paths.append(f'<path fill="url(#{gid})" transform="translate({tx+ox:.0f},{ty+oy:.0f})" d="{d_}"/>')
out = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" width="512" height="512" role="img" aria-label="AureonCare"><title>AureonCare</title><defs>{"".join(defs)}</defs>{"".join(paths)}</svg>'
open(OUT, 'w').write(out); print(K, len(paths), 'paths', len(out) // 1024, 'KB')
for f in ('mark-4x.png', 'tmpmask.png'):
    if os.path.exists(f): os.remove(f)
