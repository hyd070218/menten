"""把全部部件写成中间格式：public 之外的 .cache/export/{mesh}.bin + scene.json，供 JS 端量化压缩为 GLB。"""
import numpy as np, os, json, math
from dims import D, CACHE, ROOT
from mesh import from_man, crease_normals, open_edges, weld, Mesh
import base, bake
OUT = os.path.join(CACHE, '..', 'export'); os.makedirs(OUT, exist_ok=True)
B = D['base']; TOP = B['top']; C = D['center']
meshes, nodes = {}, []
def wr(name, lod, v, n, f, m):
    fn = f'{name}.{lod}.bin'; v, n, f = np.asarray(v, 'f4'), np.asarray(n, 'f4'), np.asarray(f, 'u4')
    with open(os.path.join(OUT, fn), 'wb') as h: h.write(v.tobytes()); h.write(n.tobytes()); h.write(np.asarray(m, 'u1').tobytes()); h.write(f.tobytes())
    meshes.setdefault(name, {})[str(lod)] = {'file': fn, 'nv': len(v), 'nf': len(f), 'open': open_edges(weld(Mesh(v, f), 1e-6))}
def node(id, mesh, group, M=None): nodes.append({'id': id, 'mesh': mesh, 'group': group, 'matrix': (np.eye(4) if M is None else M).T.flatten().round(9).tolist()})
def T(x, y, z, ry=0, s=(1, 1, 1)):
    c, q = math.cos(ry), math.sin(ry); M = np.eye(4); M[:3, :3] = np.array([[c, 0, q], [0, 1, 0], [-q, 0, c]])@np.diag(s); M[:3, 3] = x, y, z; return M
# 环与机械件
P = os.path.join(CACHE, 'rings')
for fn in sorted(os.listdir(P)):
    k = fn[:-4]
    for i, q in enumerate(('', '1', '2')): d = np.load(os.path.join(P+q, fn)); wr(k, i, d['v'], d['n'], d['f'], d['m'])
    node(k, k, str(d['frame']))
# 水趺
m = from_man(base.frame()); ph = os.path.join(CACHE, 'frame.npz'); v, n, f, mk = bake.bake_hard(m, [m], rays=48, crays=20, ao_r=.18, cav_r=.006); wr('frame', 0, v, n, f, mk); node('base.frame', 'frame', 'ground')
# 雕塑
for k in ('dragon_body', 'dragon_head', 'column', 'ao', 'saddle', 'mountain', 'rock', 'foot', 'spout', 'panel_outer', 'panel_scroll'):
    d = np.load(os.path.join(CACHE, 'sculpt', k+'.npz'))
    for i in range(3): wr(k, i, d[f'v{i}'], d[f'n{i}'], d[f'f{i}'], d[f'm{i}'])
r = B['dragonR']; names = {(1, 1): 'se', (-1, 1): 'sw', (1, -1): 'ne', (-1, -1): 'nw'}
for (sx, sz), nm in names.items():
    # 局部 u 指向仪心：u=(-sx,-sz)/√2；东西两侧互为镜像
    u = np.array([-sx, 0, -sz])/math.sqrt(2); w = np.cross(u, [0, 1, 0]); mir = sx*sz; M = np.eye(4); M[:3, 0] = u; M[:3, 1] = [0, 1, 0]; M[:3, 2] = w*mir; M[:3, 3] = sx*r, TOP+.006, sz*r
    node('support.dragon.'+nm, 'dragon_body', 'ground', M); node('support.dragonhead.'+nm, 'dragon_head', 'ground', M); node('support.rock.'+nm, 'rock', 'ground', T(sx*r, TOP+.006, sz*r, math.atan2(-sx, -sz)))
    q = B['half']-B['cornerS']/2; node('base.foot.'+nm, 'foot', 'ground', T(sx*q, 0, sz*q)); e = D['mountain']['dist']
    node('mountain.'+{'se': 'xun', 'sw': 'kun', 'ne': 'gen', 'nw': 'qian'}[nm], 'mountain', 'ground', T(sx*e, 0, sz*e, {'se': .3, 'sw': 1.9, 'ne': 3.4, 'nw': 5.0}[nm]*0+math.pi/2*list(names).index((sx, sz))))
node('base.foot.c', 'foot', 'ground'); node('support.ao', 'ao', 'ground', T(0, TOP+.006, 0)); node('support.column', 'column', 'ground', T(0, TOP, 0)); node('support.saddle', 'saddle', 'ground', T(0, TOP, 0))
h, yc = B['half'], TOP-.0745
def V(cx, cy, cz, a): return T(cx, cy, cz, a)                                       # 面板局部 +Z 朝外
for i, (nx, nz) in enumerate(((0, 1), (1, 0), (0, -1), (-1, 0))):
    a = math.atan2(nx, nz); t = (nz, -nx); nm = 'senw'[i]
    node(f'base.relief.{nm}', 'panel_outer', 'ground', V(nx*h, yc, nz*h, a))
    for s, q in ((1, 'a'), (-1, 'b')):
        node(f'base.spout.{nm}{q}', 'spout', 'ground', V(nx*(h+.003)+t[0]*s*.45, yc, nz*(h+.003)+t[1]*s*.45, a))
        o = .535; d = h-B['beamW']; node(f'base.scroll.{nm}{q}', 'panel_scroll', 'ground', V(nx*d+t[0]*s*o, yc, nz*d+t[1]*s*o, a+math.pi))
        d = B['beamW']/2; node(f'base.scroll.c{nm}{q}', 'panel_scroll', 'ground', V(nx*d+t[0]*s*.60, yc, nz*d+t[1]*s*.60, a))
json.dump({'meshes': meshes, 'nodes': nodes}, open(os.path.join(OUT, 'scene.json'), 'w'), indent=0)
nw = [(k+'.'+l, x['open']) for k, a in meshes.items() for l, x in a.items() if x['open']]
print('网格', len(meshes), '节点', len(nodes), 'LOD0 合计', sum(meshes[x['mesh']]['0']['nf'] for x in nodes), '唯一', sum(a['0']['nf'] for a in meshes.values())); print('非水密:', nw)
