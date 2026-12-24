"""有向距离场雕塑内核：稀疏分块求值 + Marching Cubes + 高模到低模属性传递。单位：米。"""
import numpy as np, os
from multiprocessing import Pool
from scipy.spatial import cKDTree
from skimage.measure import marching_cubes
BIG = 1.0

def smin(a, b, k):
    if k <= 0: return np.minimum(a, b)
    h = np.clip(0.5+0.5*(b-a)/k, 0, 1); return b+(a-b)*h-k*h*(1-h)
def smax(a, b, k): return -smin(-a, -b, k)
def ss(a, b, x): t = np.clip((x-a)/(b-a), 0, 1); return t*t*(3-2*t)
def unit(v): v = np.asarray(v, float); return v/np.linalg.norm(v)

class Prim:
    """box: 包围盒；fn(p)->d；k: 与已有形体的融合半径；op: 'u' 并 / 's' 减。"""
    def __init__(s, lo, hi, fn, k=0.01, op='u'): s.lo, s.hi, s.fn, s.k, s.op = np.asarray(lo, float), np.asarray(hi, float), fn, k, op

def ellipsoid(c, r, k=0.01, R=None, op='u'):
    c, r = np.asarray(c, float), np.asarray(r, float); m = r.max()
    def fn(p):
        q = p-c
        if R is not None: q = q@R
        a = np.linalg.norm(q/r, axis=1); b = np.linalg.norm(q/(r*r), axis=1); return a*(a-1)/np.maximum(b, 1e-6)
    return Prim(c-m, c+m, fn, k, op)

def spline(pts, n, closed=False):
    """向心 Catmull-Rom；返回 n 个等弧长点与对应的控制参数。"""
    P = np.asarray(pts, float); m = len(P)
    E = np.vstack([2*P[0]-P[1], P, 2*P[-1]-P[-2]]); out, par = [], []
    for i in range(m-1):
        p0, p1, p2, p3 = E[i:i+4]
        t0 = 0; t1 = t0+max(np.linalg.norm(p1-p0), 1e-9)**.5; t2 = t1+max(np.linalg.norm(p2-p1), 1e-9)**.5; t3 = t2+max(np.linalg.norm(p3-p2), 1e-9)**.5
        t = np.linspace(t1, t2, 60, endpoint=(i == m-2))[:, None]
        a1 = (t1-t)/(t1-t0)*p0+(t-t0)/(t1-t0)*p1; a2 = (t2-t)/(t2-t1)*p1+(t-t1)/(t2-t1)*p2; a3 = (t3-t)/(t3-t2)*p2+(t-t2)/(t3-t2)*p3
        b1 = (t2-t)/(t2-t0)*a1+(t-t0)/(t2-t0)*a2; b2 = (t3-t)/(t3-t1)*a2+(t-t1)/(t3-t1)*a3
        out.append((t2-t)/(t2-t1)*b1+(t-t1)/(t2-t1)*b2); par.append(i+(t[:, 0]-t1)/(t2-t1))
    Q, u = np.vstack(out), np.concatenate(par); s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Q, axis=0), axis=1))])
    x = np.linspace(0, s[-1], n); return np.column_stack([np.interp(x, s, Q[:, k]) for k in range(3)]), np.interp(x, s, u), x

class Sweep:
    """变截面扫掠体。r: 控制点半径；flat: 截面 (法向, 副法向) 比例；up: 控制点处的“背”方向。"""
    def __init__(s, pts, r, up=None, flat=(1, 1), step=0.003, pad=0.0):
        L = sum(np.linalg.norm(np.diff(np.asarray(pts, float), axis=0), axis=1)); n = max(int(L/step), 12)
        s.C, u, s.s = spline(pts, n); s.h = s.s[1]; i = np.arange(len(pts))
        s.r = np.maximum(np.interp(u, i, np.asarray(r, float)), 0.0004); s.u = u
        k = np.array([.25, .5, .25]); 
        for _ in range(10): s.r[1:-1] = np.convolve(s.r, k, 'valid')
        T = np.gradient(s.C, axis=0); s.T = T/np.linalg.norm(T, axis=1, keepdims=True)
        if up is None: up = [unit(np.cross(s.T[0], [0.31, 0.2, 0.93]))]*2
        up = np.asarray(up, float); j = np.linspace(0, len(pts)-1, len(up)) if len(up) != len(pts) else i
        U = np.column_stack([np.interp(u, j, up[:, q]) for q in range(3)])
        N = U-s.T*np.einsum('ij,ij->i', U, s.T)[:, None]; s.N = N/np.linalg.norm(N, axis=1, keepdims=True); s.B = np.cross(s.T, s.N)
        s.flat = np.array(flat, float); s.tree = cKDTree(s.C); m = (s.r*s.flat.max()+pad); s.lo = (s.C-m[:, None]).min(0); s.hi = (s.C+m[:, None]).max(0); s.L = s.s[-1]
    def coords(s, p):
        _, i = s.tree.query(p); d = p-s.C[i]; ds = np.einsum('ij,ij->i', d, s.T[i]); f = np.clip(ds/s.h, -1, 1)
        j = np.clip(i+np.sign(f).astype(int), 0, len(s.C)-1); w = np.abs(f)[:, None]
        C = s.C[i]*(1-w)+s.C[j]*w; N = s.N[i]*(1-w)+s.N[j]*w; B = s.B[i]*(1-w)+s.B[j]*w; r = s.r[i]*(1-w[:, 0])+s.r[j]*w[:, 0]
        q = p-C; x, y = np.einsum('ij,ij->i', q, N), np.einsum('ij,ij->i', q, B)
        S = np.clip(s.s[i]+ds, 0, s.L); e = np.where((i == 0) & (ds < 0) | (i == len(s.C)-1) & (ds > 0), np.abs(ds), 0)
        return S, x, y, r, e
    def dist(s, S, x, y, r, e):
        a, b = r*s.flat[0], r*s.flat[1]; rho = np.sqrt((x/a)**2+(y/b)**2+(e/np.minimum(a, b))**2+1e-12)
        g = np.sqrt((x/a**2)**2+(y/b**2)**2+(e/np.minimum(a, b)**2)**2+1e-12); return rho*(rho-1)/np.maximum(g, 1e-6)
    def prim(s, k=0.01, relief=None, pad=0.0, op='u'):
        def fn(p):
            c = s.coords(p); d = s.dist(*c)
            if relief is not None:
                m = np.abs(d) < 0.03
                if m.any(): d = d.copy(); d[m] -= relief(s, *[q[m] for q in c])
            return d
        return Prim(s.lo-pad, s.hi+pad, fn, k, op)

def tube(pts, r, k=0.008, up=None, flat=(1, 1), relief=None, step=0.003, op='u', pad=0.0):
    r = np.broadcast_to(r, (len(pts),)) if np.ndim(r) == 0 or len(np.atleast_1d(r)) == 1 else np.asarray(r)
    if len(r) != len(pts): r = np.interp(np.linspace(0, 1, len(pts)), np.linspace(0, 1, len(r)), r)
    return Sweep(pts, r, up, flat, step).prim(k, relief, pad, op)

def scales(b, a, n, nose=0.35):
    """瓦叠鳞片：b 沿身体向尾的无量纲长度，a∈[0,1) 环向，n 每圈鳞数。返回 0..1 高度。"""
    a = a*n; k0 = np.floor(b*2).astype(int); h = np.zeros_like(b); done = np.zeros(len(b), bool)
    for dk in (-2, -1, 0):
        k = k0+dk; y = b-k/2; x = (a-0.5*(k & 1)+0.5) % 1.0-0.5
        t = np.clip((y-nose)/(1.12-nose), 0, 1); w = 0.56*np.sqrt(np.maximum(1-t**2.0, 0)); inside = (np.abs(x) < w) & (y >= 0) & (y < 1.12) & ~done
        e = np.minimum((w-np.abs(x))*2.4, 1); rim = np.clip(e*4, 0, 1)**0.6
        v = (0.18+0.78*np.clip(y, 0, 1))*(0.72+0.28*rim)-0.10*np.exp(-(x/0.05)**2)*(y > 0.25)+0.10*(1-4*x*x)
        h = np.where(inside, v, h); done |= inside
    return h

_PR = None; _N = 28
def field(prims, p):
    d = np.full(len(p), BIG); lo, hi = p.min(0), p.max(0)
    for q in prims:
        m = q.k+0.004
        if np.any(q.lo-m > hi) or np.any(q.hi+m < lo): 
            continue
        e = q.fn(p)
        d = smin(d, e, q.k) if q.op == 'u' else smax(d, -e, q.k)
    return d

def _job(a):
    o, h = a; n = _N; diag = np.sqrt(3)*n*h/2
    near = [q for q in _PR if not (np.any(q.lo-0.006 > o+n*h) or np.any(q.hi+0.006 < o))]
    if not any(q.op == 'u' for q in near): return None
    g = np.linspace(0, n*h, 5); G = np.stack(np.meshgrid(g, g, g, indexing='ij'), -1).reshape(-1, 3)+o
    c = field(near, G)
    if np.min(np.abs(c)) > n*h/4*np.sqrt(3)/2*1.6+0.006: return None
    ax = (np.arange(n+3)-1)*h; P = np.stack(np.meshgrid(ax, ax, ax, indexing='ij'), -1).reshape(-1, 3)+o
    F = field(near, P).reshape(n+3, n+3, n+3); I = F[1:-1, 1:-1, 1:-1]
    I = np.where(np.abs(I) < 1e-8, 1e-8, I).astype(np.float32)          # 避免恰为零的体素产生退化面
    if I.min() >= 0 or I.max() <= 0: return None
    v, f, _, _ = marching_cubes(I, 0.0)
    gr = np.stack(np.gradient(F), -1)[1:-1, 1:-1, 1:-1]; i = np.clip(np.floor(v).astype(int), 0, n-1); t = v-i; nn = np.zeros_like(v)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (dx*t[:, 0]+(1-dx)*(1-t[:, 0]))*(dy*t[:, 1]+(1-dy)*(1-t[:, 1]))*(dz*t[:, 2]+(1-dz)*(1-t[:, 2])); nn += w[:, None]*gr[i[:, 0]+dx, i[:, 1]+dy, i[:, 2]+dz]
    return (v*h+o).astype('f4'), nn.astype('f4'), f.astype('i4')

def polygonize(prims, h, lo=None, hi=None, procs=4):
    """返回 (v, n, f) 高模。"""
    global _PR; _PR = prims
    U = [q for q in prims if q.op == 'u']; lo = np.min([q.lo for q in U], 0)-0.01 if lo is None else np.asarray(lo, float); hi = np.max([q.hi for q in U], 0)+0.01 if hi is None else np.asarray(hi, float)
    lo = np.floor(lo/h)*h; st = _N*h; N = np.ceil((hi-lo)/st).astype(int)
    J = [(lo+np.array([i, j, k])*st, h) for i in range(N[0]) for j in range(N[1]) for k in range(N[2])]
    with Pool(procs) as po: R = [r for r in po.imap_unordered(_job, J, chunksize=max(len(J)//600, 1)) if r]
    V, NN, F, o = [], [], [], 0
    for v, n, f in R: V.append(v); NN.append(n); F.append(f+o); o += len(v)
    V, NN, F = np.vstack(V), np.vstack(NN), np.vstack(F)
    q = np.round((V-lo)/(h*1e-3)).astype(np.int64); key = q[:, 0]*(1 << 42)+q[:, 1]*(1 << 21)+q[:, 2]
    _, idx, inv = np.unique(key, return_index=True, return_inverse=True); F = inv.reshape(-1)[F]; F = F[(F[:, 0] != F[:, 1]) & (F[:, 1] != F[:, 2]) & (F[:, 0] != F[:, 2])]
    V, NN = V[idx].astype(float), NN[idx].astype(float); NN /= np.maximum(np.linalg.norm(NN, axis=1, keepdims=True), 1e-12)
    a, b, c = V[F[:, 0]], V[F[:, 1]], V[F[:, 2]]
    if np.einsum('ij,ij->i', np.cross(b-a, c-a), NN[F[:, 0]]).mean() < 0: F = F[:, ::-1]
    return V, NN, F

def largest(V, NN, F, keep=0.002):
    """去除悬空碎屑（体素级小连通块）。"""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    n = len(V); e = np.vstack([F[:, :2], F[:, 1:]]); _, l = connected_components(coo_matrix((np.ones(len(e), 'i1'), (e[:, 0], e[:, 1])), shape=(n, n)), directed=False)
    c = np.bincount(l); ok = c[l] > keep*n; m = np.cumsum(ok)-1; F = F[ok[F].all(1)]; return V[ok], NN[ok], m[F], int((c > keep*n).sum())

def curvature(V, N, F, it=2):
    """离散平均曲率（凸为正），单位 1/m，邻域平滑。"""
    e = np.vstack([F[:, [0, 1]], F[:, [1, 2]], F[:, [2, 0]]]); e = np.vstack([e, e[:, ::-1]]); d = V[e[:, 0]]-V[e[:, 1]]; w = np.einsum('ij,ij->i', d, N[e[:, 0]])/np.maximum((d*d).sum(1), 1e-12)*2
    n = len(V); c = np.maximum(np.bincount(e[:, 0], minlength=n), 1); H = np.bincount(e[:, 0], w, n)/c
    for _ in range(it): H = 0.4*H+0.6*np.bincount(e[:, 0], H[e[:, 1]], n)/c
    return H

def decimate(V, NN, F, target):
    """二次误差简化，并从高模回传精确法线。返回 v,n,f,idx(高模最近点)。"""
    import fast_simplification as fs
    if len(F) > target:
        v, f = fs.simplify(V.astype('f4'), F.astype('i4'), target_count=int(target), agg=4)
    else: v, f = V, F
    _, i = cKDTree(V).query(v); n = NN[i]
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]; fn = np.cross(b-a, c-a); g = np.zeros_like(v, dtype=float)
    for k in range(3): np.add.at(g, f[:, k], fn)
    g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-15)
    bad = np.einsum('ij,ij->i', g, n) < 0.35; n = np.where(bad[:, None], g, n); return np.asarray(v, float), n, f, i
