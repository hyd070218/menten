import numpy as np, os, sys, time
from concurrent.futures import ProcessPoolExecutor
from rings import build, p2w, WP
def p2w_m(): return WP
from mesh import from_man, Mesh
import bake, hashlib
from dims import CACHE
LOD = os.environ.get('GT_LOD', '0'); OUT = os.path.join(CACHE, 'rings'+('' if LOD == '0' else LOD)); os.makedirs(OUT, exist_ok=True)
def job(a):
    k, m, occ, fr = a; h = hashlib.sha1()
    for x in [m]+occ: h.update(x.v.astype('f4').tobytes()); h.update(x.f.astype('i4').tobytes())
    h.update(open(bake.__file__, 'rb').read()); h = h.hexdigest(); fn = os.path.join(OUT, k+'.npz')      # 内容未变则跳过
    if os.path.exists(fn):
        d = np.load(fn)
        if 'h' in d and str(d['h']) == h: return k, len(d['v']), len(d['f'])
    v, n, f, mk = bake.bake_hard(m, occ, rays=28 if LOD == '0' else 18)
    np.savez(fn, h=h, v=v.astype('f4'), n=n.astype('f4'), f=f.astype('i4'), m=mk, frame=fr); return k, len(v), len(f)
if __name__ == '__main__':
    t = time.time(); P = build(); M = {k: from_man(m) for k, (m, fr) in P.items()}; print('建模 %.1fs' % (time.time()-t)); J = []
    for k, (m, fr) in P.items():
        sysm = k.split('.')[0]; w = sysm == 'liuhe'
        occ = [from_man(p2w(P[j][0]) if (fr == 'world' and P[j][1] == 'polar') else P[j][0].transform(np.hstack([np.linalg.inv(p2w_m()), np.zeros((3, 1))])) if (fr == 'polar' and P[j][1] == 'world') else P[j][0]) for j in P if j.split('.')[0] == sysm and (j != 'siyou.tube' or k == j) and (k != 'siyou.tube' or j in ('siyou.tube',)) and (j == k or j.split('.')[1] not in ('keys', 'pins'))]
        J.append((k, M[k], occ, fr))
    with ProcessPoolExecutor(int(os.environ.get('GT_PROCS', 4))) as ex:
        T = [r[2] for r in ex.map(job, J)]; print('LOD', LOD, '三角形', sum(T))
    print('共 %.1fs' % (time.time()-t))
