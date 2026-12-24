"""网格基础工具：焊接、折角法线、水密性检查、布尔运算封装。"""
import numpy as np, manifold3d as m3

class Mesh:
    """v:(n,3) f:(m,3) 外加可选逐顶点属性 a:(n,k)。"""
    def __init__(s, v, f, a=None):
        s.v = np.asarray(v, np.float64); s.f = np.asarray(f, np.int64); s.a = a
    def xf(s, M):
        M = np.asarray(M, float); v = s.v @ M[:3, :3].T + M[:3, 3]
        f = s.f[:, ::-1] if np.linalg.det(M[:3, :3]) < 0 else s.f
        return Mesh(v, f, s.a)
    def move(s, x, y, z): return Mesh(s.v + np.array([x, y, z]), s.f, s.a)

def concat(ms):
    v, f, a, o = [], [], [], 0
    for m in ms:
        v.append(m.v); f.append(m.f + o); o += len(m.v)
        if m.a is not None: a.append(m.a)
    return Mesh(np.vstack(v), np.vstack(f), np.vstack(a) if len(a) == len(ms) else None)

def weld(m, tol=1e-6):
    q = np.round(m.v / tol).astype(np.int64)
    _, idx, inv = np.unique(q, axis=0, return_index=True, return_inverse=True)
    f = inv.reshape(-1)[m.f]
    ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])
    return Mesh(m.v[idx], f[ok])

def open_edges(m):
    """返回不成对的有向边数量；0 表示水密且朝向一致。"""
    e = np.vstack([m.f[:, [0, 1]], m.f[:, [1, 2]], m.f[:, [2, 0]]])
    n = len(m.v); k = e[:, 0] * n + e[:, 1]; r = e[:, 1] * n + e[:, 0]
    uk, ck = np.unique(k, return_counts=True); ur, cr = np.unique(r, return_counts=True)
    if len(uk) == len(ur) and np.array_equal(uk, ur) and np.array_equal(ck, cr): return 0
    return int(len(np.setdiff1d(uk, ur)) + len(np.setdiff1d(ur, uk)))

def volume(m):
    a, b, c = m.v[m.f[:, 0]], m.v[m.f[:, 1]], m.v[m.f[:, 2]]
    return float(np.einsum('ij,ij->i', a, np.cross(b, c)).sum() / 6)

def to_man(m):
    w = m3.Mesh(vert_properties=np.asarray(m.v, np.float32), tri_verts=np.asarray(m.f, np.uint32))
    w.merge()
    r = m3.Manifold(w)
    if r.status() != m3.Error.NoError: raise RuntimeError('非流形网格: %s, 开放边 %d' % (r.status(), open_edges(weld(m))))
    return r

def from_man(M):
    g = M.to_mesh(); return Mesh(np.asarray(g.vert_properties)[:, :3], np.asarray(g.tri_verts))

def crease_normals(m, deg=36, area=True):
    """按折角拆分顶点并计算面积加权法线：大平面保持平整，倒角平滑过渡。返回 (v,n,f,src)。"""
    v, f = m.v, m.f
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(b - a, c - a); ar = np.linalg.norm(fn, axis=1); ar[ar == 0] = 1e-20
    un = fn / ar[:, None]
    # 每个角：同顶点且夹角小于阈值的面参与平均
    cf = np.repeat(np.arange(len(f)), 3); cv = f.reshape(-1)
    order = np.argsort(cv, kind='stable'); cv_s = cv[order]; cf_s = cf[order]
    start = np.searchsorted(cv_s, np.arange(len(v))); cnt = np.bincount(cv, minlength=len(v))
    cosT = np.cos(np.radians(deg)); acc = np.zeros((len(cv), 3))
    w = ar if area else np.ones_like(ar)
    mx = int(cnt.max())
    for k in range(mx):
        sel = np.nonzero(cnt[cv] > k)[0]
        of = cf_s[start[cv[sel]] + k]
        d = np.einsum('ij,ij->i', un[cf[sel]], un[of])
        g = d > cosT
        acc[sel[g]] += un[of[g]] * w[of[g]][:, None]
    L = np.linalg.norm(acc, axis=1); L[L == 0] = 1; acc /= L[:, None]
    key = np.column_stack([cv, np.round(acc * 400).astype(np.int64)])
    _, idx, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return v[cv[idx]], acc[idx], inv.reshape(-1).reshape(-1, 3), cv[idx]

def box(cx, cy, cz, sx, sy, sz, bevel=0.0, seg=2):
    """倒圆角的长方体（中心 + 全尺寸），由 8 个球角凸包得到。"""
    if bevel <= 0: return m3.Manifold.cube([sx, sy, sz], True).translate([cx, cy, cz])
    pts = []
    an = np.linspace(0, np.pi / 2, seg + 1)
    for ix in (-1, 1):
        for iy in (-1, 1):
            for iz in (-1, 1):
                c = np.array([ix * (sx / 2 - bevel), iy * (sy / 2 - bevel), iz * (sz / 2 - bevel)])
                for p in an:
                    for q in an:
                        n = np.array([np.cos(p) * np.cos(q), np.sin(p) * np.cos(q), np.sin(q)])
                        pts.append(c + bevel * n * [ix, iy, iz])
    return m3.Manifold.hull_points(np.array(pts)).translate([cx, cy, cz])

def revolve(profile, n=64):
    """闭合轮廓 [(r, h)...] 绕 Y 轴旋转成实体。"""
    p = np.asarray(profile, float)
    a = 0.5*np.sum(p[:, 0]*np.roll(p[:, 1], -1)-np.roll(p[:, 0], -1)*p[:, 1])
    if a < 0: p = p[::-1]
    return m3.CrossSection([p[:, :2].copy()]).revolve(n).rotate([-90, 0, 0])

def cyl(r, h0, h1, n=64, bevel=0.0, r_in=0.0):
    b = bevel
    if r_in > 0:
        p = [(r_in + b, h0), (r - b, h0), (r, h0 + b), (r, h1 - b), (r - b, h1), (r_in + b, h1), (r_in, h1 - b), (r_in, h0 + b)]
    else:
        p = [(0, h0), (r - b, h0), (r, h0 + b), (r, h1 - b), (r - b, h1), (0, h1)]
    q = [p[0]]
    for x in p[1:]:
        if x != q[-1]: q.append(x)
    return revolve(q, n)
