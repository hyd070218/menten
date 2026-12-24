"""以真实网格做布尔求交，核验静态装配与典型转动姿态下的干涉体积、同心度与轴线。约 40 秒。"""
import sys, os, json, numpy as np, manifold3d as m3
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'modeling'))
import rings; from mesh import from_man
P = None
def rot(m, k, a):                                  # 关节转动（极轴坐标系）：三辰/四游绕 Y'，窥管绕 X'
    return m.rotate([a, 0, 0]) if k == 'tube' else m.rotate([0, -a, 0])
def grp(k):
    if k == 'liuhe': return [(n, rings.w2p(m) if f == 'world' else m) for n, (m, f) in P.items() if n.startswith('liuhe')]
    if k == 'tube': return [('siyou.tube', P['siyou.tube'][0])]
    return [(n, m) for n, (m, f) in P.items() if n.startswith(k) and n != 'siyou.tube']
def vol(a, b): x = (a ^ b); return 0.0 if x.is_empty() else x.volume()*1e9          # mm³
def static(_):
    out = []; L = [(n, rings.w2p(m) if f == 'world' else m) for n, (m, f) in P.items()]
    for i in range(len(L)):
        for j in range(i): 
            v = vol(L[i][1], L[j][1])
            if v > 1: out.append((L[i][0], L[j][0], round(v, 1)))
    return '静态装配（初始姿态，两两求交）', out
def sweep(a):
    A, B, k, angs = a; out = []; MB = grp(B); U = m3.Manifold.batch_boolean([m for _, m in grp(A)], m3.OpType.Add)
    MB = m3.Manifold.batch_boolean([m for _, m in MB], m3.OpType.Add)
    for t in angs:
        v = vol(U, rot(MB, k, t))
        if v > 1: out.append((A, B, f'{t}°', round(v, 1)))
    return f'{A} ← {B} 转动 {len(angs)} 个姿态', out
if __name__ == '__main__':
    P = rings.build(); A = list(range(0, 360, 24)); J = [('liuhe', 'sanchen', 'y', [a+7 for a in A]), ('sanchen', 'siyou', 'y', [a+11 for a in A]), ('liuhe', 'siyou', 'y', [a+5 for a in A[::3]]), ('siyou', 'tube', 'tube', [0, 4, 12, 30, 57.93, 90, 123, 150, 171, 180])]; bad = 0
    from multiprocessing import get_context
    with ProcessPoolExecutor(4, mp_context=get_context('fork')) as ex:
        R = [ex.submit(static, 0)]+[ex.submit(sweep, j) for j in J]
        for r in R:
            t, o = r.result(); bad += len(o); print(('✓ ' if not o else '✗ ')+t, o if o else '无干涉')
    # 同心与同轴
    for n in ('liuhe.meridian.e', 'liuhe.equator', 'sanchen.equator', 'siyou.ring.a'):
        v = from_man(P[n][0]).v; ax = 0 if 'meridian' in n or 'siyou' in n else 1; q = np.delete(v, ax, 1); r = np.linalg.norm(q, axis=1); s = q[r > r.max()-1e-4]; c = np.linalg.lstsq(np.column_stack([2*s, np.ones(len(s))]), (s**2).sum(1), rcond=None)[0]; e = np.hypot(c[0], c[1])*1e3; ok = e < .01; bad += not ok; print('✓' if ok else '✗', n, f'圆心偏差 {e:.4f} mm')
    sys.exit(1 if bad else 0)
