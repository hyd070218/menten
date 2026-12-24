"""雕塑类部件：高模 → 三级 LOD → 属性烘焙。按源码哈希缓存。用法: build_sculpt.py [名称...]"""
import numpy as np, os, sys, time, hashlib
import dragon, dragon_head, base, bake, sdf
from sdf import *
from mesh import from_man, Mesh
from dims import CACHE, ROOT
OUT = os.path.join(CACHE, 'sculpt'); os.makedirs(OUT, exist_ok=True)
# 名称: (体素, 图元函数, [LOD 三角形数], 源文件)
SPEC = {
    'dragon_body': (.0018, dragon.body_prims, (190000, 60000, 16000), dragon),
    'dragon_head': (.00125, dragon_head.head_prims, (170000, 52000, 14000), dragon_head),
    'column': (.0018, base.column_prims, (150000, 48000, 13000), base), 'ao': (.0018, base.ao_prims, (100000, 34000, 9000), base),
    'saddle': (.0014, base.saddle_prims, (30000, 11000, 3500), base), 'mountain': (.0024, base.mountain_prims, (120000, 36000, 9000), base),
    'rock': (.0015, base.rock_prims, (46000, 15000, 4500), base), 'foot': (.0016, base.foot_prims, (34000, 11000, 2600), base),
    'spout': (.0007, base.spout_prims, (14000, 5000, 1400), base),
    'panel_outer': (0, base.panel_outer, (64000, 22000, 6000), base), 'panel_scroll': (0, base.panel_scroll, (22000, 8000, 2200), base) }
def dimkey(k):                                           # 只把相关尺寸计入缓存键
    from dims import D; q = [D['center'], D['base'], D['liuhe']['horizon'], D['mountain']]+([D['liuhe']['meridian']] if k == 'saddle' else []); return str(q)
def go(k):
    h, fn, lods, mod = SPEC[k]; t = time.time(); path = os.path.join(OUT, k+'.npz')
    sig = hashlib.sha1((open(mod.__file__).read()+open(sdf.__file__).read()+open(bake.__file__).read()+dimkey(k)+str(SPEC[k][0])+str(lods)).encode()).hexdigest()
    if os.path.exists(path) and str(np.load(path)['h']) == sig: print(k, '缓存'); return
    if k.startswith('panel'): V, N, F = fn().mesh(0)
    else: V, N, F = polygonize(fn(), h); V, N, F, c = largest(V, N, F, .0004)
    Hc = curvature(V, N, F, 3); R = {'h': sig}; base_ = None
    if k == 'dragon_head': V, N = dragon_head.to_dragon(V, N)
    for i, tg in enumerate(lods):
        v, n, f, j = decimate(V, N, F, tg); H = Hc[j]
        if i == 0:
            occ = [Mesh(v, f)]
            if k.startswith('dragon'):                                              # 首、身互为遮挡
                o = os.path.join(OUT, {'dragon_body': 'dragon_head', 'dragon_head': 'dragon_body'}[k]+'.npz')
                if os.path.exists(o): q = np.load(o); occ.append(Mesh(q['v1'], q['f1']))
            sc = bake.scene(occ); A = bake.ao(sc, v, n, 40, .22, .0012); C = bake.ao(sc, v, n, 16, .016, .0006); base_ = (cKDTree(v), A, C)
            for _ in range(2):                                                      # 轻度平滑去噪
                e = np.vstack([f[:, :2], f[:, 1:], f[:, [2, 0]]]); m = np.bincount(e[:, 0], minlength=len(v))+1; A = (A+np.bincount(e[:, 0], A[e[:, 1]], len(v)))/m; C = (C+np.bincount(e[:, 0], C[e[:, 1]], len(v)))/m
            base_ = (base_[0], A, C)
        else: _, q = base_[0].query(v); A, C = base_[1][q], base_[2][q]
        w = np.clip((H-60)/260, 0, 1); cv = C*np.clip(1+(H+40)/520*(H < -40), .25, 1)
        R.update({f'v{i}': v.astype('f4'), f'n{i}': n.astype('f4'), f'f{i}': f.astype('i4'), f'm{i}': bake.pack(A, cv, w)})
    np.savez(path, **R); print(k, '高模', len(F), 'LOD', [len(R[f'f{i}']) for i in range(3)], '%.0fs' % (time.time()-t), flush=True)
if __name__ == '__main__':
    for k in (sys.argv[1:] or SPEC): go(k)
