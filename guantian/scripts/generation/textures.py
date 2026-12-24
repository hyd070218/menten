"""可无缝平铺的青铜细节贴图（程序化生成，无第三方素材）。
bronze_masks: R 锈层分布 G 铸造砂眼 B 划痕 A 流痕/积尘   bronze_normal: RG 法线"""
import numpy as np, os; from PIL import Image; from scipy.ndimage import gaussian_filter, map_coordinates
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); O = R+'/public/textures/'; N = 1024; g = np.random.default_rng(1437)
fx = np.fft.fftfreq(N)[:, None]*N; fy = np.fft.fftfreq(N)[None]*N; K = np.hypot(fx, fy); K[0, 0] = 1
def noise(beta, lo=1, hi=512, ax=1.0, ay=1.0):
    k = np.hypot(fx*ax, fy*ay); k[0, 0] = 1; F = np.fft.fft2(g.standard_normal((N, N)))*k**(-beta/2)*((k >= lo) & (k <= hi)); z = np.fft.ifft2(F).real; return (z-z.mean())/z.std()
def u(z, a=1, b=99): p, q = np.percentile(z, [a, b]); return np.clip((z-p)/(q-p), 0, 1)
def warp(z, wx, wy): i, j = np.mgrid[0:N, 0:N].astype(float); return map_coordinates(z, [i+wx, j+wy], order=1, mode='wrap')
def cells(n, k=1):
    P = g.random((n, 2))*N; i, j = np.mgrid[0:N, 0:N]; from scipy.spatial import cKDTree; t = cKDTree(P, boxsize=N); d, _ = t.query(np.column_stack([i.ravel(), j.ravel()]), k=k+1, workers=4); return [d[:, q].reshape(N, N) for q in range(k+1)]
w1, w2 = noise(3, 1, 24)*16, noise(3, 1, 24)*16
macro = warp(noise(2.9, 2, 200), w1, w2); blot = warp(noise(2.0, 8, 300), w1*.6, w2*.6); pat = u(macro*.72+blot*.42)
c0, c1 = cells(420); crust = u(c1-c0, 0, 96)                                            # 锈壳裂隙
pat = np.clip(pat*.86+.14*(1-np.exp(-crust*5)), 0, 1)
pits = np.zeros((N, N)); d0 = cells(5200)[0]; rr = 1.2+2.6*u(noise(2, 4, 90)); pits = np.clip(1-d0/rr, 0, 1)**.8*(u(noise(2.2, 2, 40)) > .42); grain = u(noise(.7, 60, 512)); G = np.clip(pits*.85+grain*.22, 0, 1)
S = np.zeros((N, N)); i, j = np.mgrid[0:N, 0:N]
for q in range(420):                                                                   # 细划痕：长短、深浅、弯曲各异
    x, y, a, L = g.random()*N, g.random()*N, g.normal(0, .55)+(np.pi/2 if g.random() < .25 else 0), g.exponential(90)+14; t = np.arange(0, L, .5); cv = g.normal(0, .0016); X = x+np.cos(a+cv*t)*t; Y = y+np.sin(a+cv*t)*t; e = g.random()**2.2*np.sin(np.pi*t/L)**.4
    for dx, dy, w in ((0, 0, 1), (1, 0, .35), (0, 1, .35)): np.maximum.at(S, ((X.astype(int)+dx) % N, (Y.astype(int)+dy) % N), e*w)
S = np.clip(gaussian_filter(S, .55, mode='wrap')*1.5, 0, 1); A = np.clip(.62*u(noise(2.2, 2, 300, 1.0, .12))+.38*u(noise(2.4, 3, 120)), 0, 1)
M = np.stack([pat, G, S, A], -1); Image.fromarray((M*255).astype('u1'), 'RGBA').save(O+'bronze_masks.webp', quality=90, method=6, exact=True)
ham = gaussian_filter(noise(3, 3, 26), 2, mode='wrap'); H = ham*.85-pits*2.1-S*.95+grain*.38+pat*.8+np.exp(-crust*7)*-.55*(pat > .5)+noise(1.6, 30, 400)*.16; H = gaussian_filter(H, .6, mode='wrap')
gx, gy = (np.roll(H, -1, 0)-np.roll(H, 1, 0))*.5, (np.roll(H, -1, 1)-np.roll(H, 1, 1))*.5; n = np.stack([-gy, -gx, np.full_like(H, 1.4)], -1); n /= np.linalg.norm(n, axis=-1, keepdims=True)
Image.fromarray(((n*.5+.5)*255).astype('u1')).save(O+'bronze_normal.webp', quality=92, method=6)
# 通用石木噪声：R 大尺度 G 细颗粒 B 木纹 A 裂纹
wood = u(np.sin((j*2*np.pi/N*9)+noise(3.2, 1, 40, .12, 1)*2.0)+noise(1.6, 6, 400, .05, 1)*.55); c0, c1 = cells(70); crack = np.exp(-u(warp(c1-c0, w1*.5, w2*.5), 0, 99)*22)*(u(noise(3, 1, 12)) > .45)
Image.fromarray((np.stack([u(noise(2.6, 2, 200)), u(noise(.9, 30, 512)), wood, crack], -1)*255).astype('u1'), 'RGBA').save(O+'surface_noise.webp', quality=86, method=6, exact=True)
print({f: os.path.getsize(O+f)//1024 for f in os.listdir(O)})
