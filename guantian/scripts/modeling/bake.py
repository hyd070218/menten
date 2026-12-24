"""逐顶点烘焙：R=环境遮蔽(大范围) G=凹槽遮蔽(毫米级) B=棱边磨损(凸曲率) A=接缝积水倾向(预留)。"""
import numpy as np
from embreex import rtcore_scene as rtcs
from embreex.mesh_construction import TriangleMesh
from mesh import crease_normals

def hemi(n, seed):
    """余弦加权半球方向（分层低差异）。"""
    i = np.arange(n)+0.5; r = np.sqrt(i/n); a = np.pi*(1+5**0.5)*i+seed
    return np.column_stack([r*np.cos(a), r*np.sin(a), np.sqrt(1-r*r)])

def scene(meshes):
    s = rtcs.EmbreeScene()
    for m in meshes: TriangleMesh(s, np.asarray(m.v[m.f], np.float32))
    return s

def ao(sc, p, n, rays, tmax, bias):
    """返回 0..1 可见度，按命中距离衰减。"""
    m = len(p); a = np.where(np.abs(n[:, [1]]) < 0.9, np.array([[0, 1., 0]]), np.array([[1., 0, 0]]))
    t = np.cross(a, n); t /= np.linalg.norm(t, axis=1, keepdims=True); b = np.cross(n, t)
    rng = np.random.default_rng(7); rot = rng.random(m)*2*np.pi; ct, st = np.cos(rot)[:, None], np.sin(rot)[:, None]
    t2, b2 = t*ct+b*st, b*ct-t*st; H = hemi(rays, 0.3); acc = np.zeros(m)
    o = (p+n*bias).astype(np.float32); tf = np.full(m, tmax, np.float32)
    for h in H:
        d = (t2*h[0]+b2*h[1]+n*h[2]).astype(np.float32)
        dist = sc.run(o, d, dists=tf.copy(), query='DISTANCE')
        hit = dist < tmax*0.9999
        acc += np.where(hit, np.clip(dist/tmax, 0, 1)**0.6, 1.0)
    return acc/rays

def convexity(m, scale=0.0022):
    """面平均曲率（仅凸），用于棱边磨亮。"""
    v, f = m.v, m.f; a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    fn = np.cross(b-a, c-a); ar = np.linalg.norm(fn, axis=1); ar = np.maximum(ar, 1e-14); un = fn/ar[:, None]
    n = len(v); F = len(f); e = np.vstack([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]); fi = np.tile(np.arange(F), 3)
    lo, hi = e.min(1), e.max(1); k = lo*n+hi; o = np.argsort(k, kind='stable'); k = k[o]; e = e[o]; fi = fi[o]
    s = np.nonzero(k[1:] == k[:-1])[0]; f0, f1 = fi[s], fi[s+1]
    L = np.linalg.norm(v[e[s, 0]]-v[e[s, 1]], axis=1); c0 = v[f[f0]].mean(1); c1 = v[f[f1]].mean(1)
    ang = np.arccos(np.clip(np.einsum('ij,ij->i', un[f0], un[f1]), -1, 1)); cv = np.einsum('ij,ij->i', un[f0], c1-c0) < 0
    # 先把近共面的相邻面并成一个区域，再按区域求凸曲率密度，避免三角剖分花纹
    g = ang < 0.012
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components
    _, lab = connected_components(coo_matrix((np.ones(g.sum()), (f0[g], f1[g])), shape=(F, F)), directed=False)
    H = np.zeros(lab.max()+1); A = np.bincount(lab, ar/2); w = np.where(cv & ~g, ang*L, 0)
    np.add.at(H, lab[f0], w/2); np.add.at(H, lab[f1], w/2)
    return np.clip(H/A*scale, 0, 1)[lab]

def bake_hard(m, occl, crease=36, ao_r=0.20, cav_r=0.004, rays=28, crays=10):
    """机加工/铸造硬表面：折角法线 + 遮罩。返回 v,n,f,mask(u8)。"""
    fw = convexity(m); v, n, f, src = crease_normals(m, crease)
    # 以磨损值拆分同法线顶点：平面与倒角在同一顶点处各自取值
    cw = np.repeat(np.round(fw*3).astype(int), 3); key = f.reshape(-1).astype(np.int64)*8+cw
    u, idx, inv = np.unique(key, return_index=True, return_inverse=True)
    vi = f.reshape(-1)[idx]; wear = cw[idx]/3; f = inv.reshape(-1, 3)
    sc = scene(occl)
    n = np.where(np.linalg.norm(n, axis=1, keepdims=True) < .5, [[0, 1., 0]], n)
    A = ao(sc, v, n, rays, ao_r, 0.0004)[vi]; C = ao(sc, v, n, crays, cav_r, 0.00008)[vi]; v, n = v[vi], n[vi]
    return v, n, f, pack(A, C, wear)

def pack(A, C, W, X=None):
    X = np.ones_like(A) if X is None else X
    return (np.clip(np.column_stack([A, C, W, X]), 0, 1)*255+0.5).astype(np.uint8)
