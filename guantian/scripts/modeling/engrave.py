"""环体几何内核：每一道刻度、每一个铭文都是真实凹刻的几何（水密实体），而非贴图。

环的局部坐标：轴向为 +Y；P(r,θ,h) = (r·sinθ, h, -r·cosθ)，θ 自北(-Z)向东(+X)增大。
四个面以 (u,v) 展开，u×v 指向面外，因此文字不会镜像：
  top: u=+θ v=r | bottom: u=-θ v=r | outer: u=-θ v=h | inner: u=+θ v=h
"""
import numpy as np, manifold3d as m3, functools, os
from fontTools.ttLib import TTFont
from fontTools.pens.basePen import BasePen
from shapely.geometry import Polygon, MultiPolygon, box as sbox
from shapely.ops import unary_union
from shapely import affinity
from mesh import Mesh, weld, open_edges
from dims import ROOT

FONT = os.path.join(ROOT, '.cache', 'fonts', 'LXGWWenKaiTC-Regular.ttf')

LOD = int(os.environ.get('GT_LOD', 0))        # 0 全精度；1 略去四分度细线；2 仅保留大字与环形

class _Flat(BasePen):
    def __init__(s, gs): super().__init__(gs); s.c = []
    def _moveTo(s, p): s.c.append([p])
    def _lineTo(s, p): s.c[-1].append(p)
    def _qCurveToOne(s, a, b):
        p = s._getCurrentPoint()
        for t in np.linspace(0, 1, 6)[1:]:
            s.c[-1].append(((1-t)**2*p[0]+2*t*(1-t)*a[0]+t*t*b[0], (1-t)**2*p[1]+2*t*(1-t)*a[1]+t*t*b[1]))
    def _curveToOne(s, a, b, c):
        p = s._getCurrentPoint()
        for t in np.linspace(0, 1, 7)[1:]:
            s.c[-1].append(tuple((1-t)**3*p[k]+3*t*(1-t)**2*a[k]+3*t*t*(1-t)*b[k]+t**3*c[k] for k in (0, 1)))

@functools.lru_cache(None)
def _font():
    f = TTFont(FONT); return f, f.getGlyphSet(), f.getBestCmap(), f['head'].unitsPerEm

@functools.lru_cache(None)
def glyph(ch):
    """单字轮廓，归一化为 1 em，中心在原点。"""
    f, gs, cm, upm = _font()
    if ord(ch) not in cm: raise KeyError('字体缺字: ' + ch)
    pen = _Flat(gs); gs[cm[ord(ch)]].draw(pen)
    cs = [np.array(c) for c in pen.c if len(c) > 2]
    ar = [0.5*np.sum(p[:, 0]*np.roll(p[:, 1], -1)-np.roll(p[:, 0], -1)*p[:, 1]) for p in cs]
    sg = np.sign(ar[int(np.argmax(np.abs(ar)))])      # 面积最大的轮廓必为外轮廓，以此判定绕向约定
    pos = [Polygon(p).buffer(0) for p, a in zip(cs, ar) if a*sg > 0]
    neg = [Polygon(p).buffer(0) for p, a in zip(cs, ar) if a*sg < 0]
    g = unary_union(pos)
    if neg: g = g.difference(unary_union(neg))
    return affinity.translate(affinity.scale(g, 1/upm, 1/upm, origin=(0, 0)), -0.5, -0.38)

def text(s, size, x=0, y=0, vertical=False, gap=1.02, rot=0, bold=0.012):
    """排布一串字。vertical=True 时自上而下。返回 shapely 图形（米）。"""
    n = len(s); out = []
    for i, ch in enumerate(s):
        if ch in ' 　': continue
        g = glyph(ch).buffer(bold)
        o = (i-(n-1)/2)*gap
        out.append(affinity.translate(g, 0, -o) if vertical else affinity.translate(g, o, 0))
    g = affinity.scale(unary_union(out), size, size, origin=(0, 0))
    if rot: g = affinity.rotate(g, rot, origin=(0, 0))
    return affinity.translate(g, x, y).simplify(size*0.0032)

def _polys(g):
    if g.is_empty: return []
    if isinstance(g, Polygon): return [g]
    return [p for p in g.geoms if isinstance(p, Polygon)]

def _loops(p):
    from shapely.geometry.polygon import orient
    p = orient(p, 1.0)
    return [np.array(p.exterior.coords)[:-1]] + [np.array(r.coords)[:-1] for r in p.interiors]

def _tri(loops):
    return np.asarray(m3.triangulate([np.asarray(l, float) for l in loops], epsilon=1e-9, allow_convex=False)), np.vstack(loops)

class Ring:
    def __init__(s, ro, ri, h0, h1, n, theta0=0.0, bevel=0.0022, seg=2):
        if LOD == 2: n, seg = (360 if n > 600 else 240), 1
        s.ro, s.ri, s.h0, s.h1, s.n, s.b = ro, ri, h0, h1, n, bevel
        s.d = 2*np.pi/n; s.t0 = theta0; s.seg = seg
        s.V, s.F, s.o = [], [], 0
        s.faces = {'top': [], 'bottom': [], 'outer': [], 'inner': []}

    def P(s, face, th, v, d):
        th = np.asarray(th, float); v = np.asarray(v, float); d = np.asarray(d, float)
        if face == 'top': r, h = v, s.h1-d
        elif face == 'bottom': r, h = v, s.h0+d
        elif face == 'outer': r, h = s.ro-d, v
        else: r, h = s.ri+d, v
        r, h, th = np.broadcast_arrays(r, h, th)
        return np.stack([r*np.sin(th), h, -r*np.cos(th)], -1)

    def _add(s, v, f):
        s.V.append(v.reshape(-1, 3)); s.F.append(np.asarray(f).reshape(-1, 3)+s.o); s.o += len(s.V[-1])

    def span(s, face):
        return (s.ri+s.b, s.ro-s.b) if face in ('top', 'bottom') else (s.h0+s.b, s.h1-s.b)
    def sgn(s, face): return 1 if face in ('top', 'inner') else -1
    def rref(s, face): return {'top': (s.ro+s.ri)/2, 'bottom': (s.ro+s.ri)/2, 'outer': s.ro, 'inner': s.ri}[face]

    def _strip(s, face, va, vb, da=0, db=0, mask=None):
        """v 从 va 到 vb 的整圈条带（可只取部分单元）。"""
        i = np.arange(s.n) if mask is None else np.nonzero(mask)[0]
        a, b = s.t0+i*s.d, s.t0+((i+1) % s.n)*s.d+np.where(i+1 == s.n, 2*np.pi, 0)*0
        q = np.stack([s.P(face, a, va, da), s.P(face, b, va, da), s.P(face, b, vb, db), s.P(face, a, vb, db)], 1)
        k = np.arange(len(i))[:, None]*4
        t = np.array([[0, 1, 2], [0, 2, 3]]) if s.sgn(face) > 0 else np.array([[0, 2, 1], [0, 3, 2]])
        s._add(q, (k[:, None]+t[None]).reshape(-1, 3))

    # —— 面上可用的带 ——
    def line(s, face, v, w=0.0007, d=0.0006):
        if LOD < 2: s.faces[face].append((v-w/2, v+w/2, 'line', d))
    def ticks(s, face, v0, v1, length, side=0, w=0.00055, d=0.0007, lip=0.00022):
        """length: 每单元刻线长度占带宽比例(0=无)。side=0 自 v0 起，1 自 v1 起。"""
        length = np.asarray(length, float)
        if LOD == 2: return
        if LOD == 1: length = np.where(length < 0.4, 0, length)
        s.faces[face].append((v0, v1, 'ticks', (np.asarray(length, float), side, w, d, lip)))
    def glyphs(s, face, v0, v1, feats, d=0.0010, lip=0.0003):
        """feats: [(θ中心(弧度), shapely 图形 (u 米, v 米; v 为绝对坐标))]"""
        if LOD == 2 and d < 0.0015: return
        s.faces[face].append((v0, v1, 'glyphs', (feats, d, lip)))
    def groove(s, face, v0, v1, d): s.faces[face].append((v0, v1, 'groove', d))

    def _ticks(s, face, v0, v1, L, side, w, d, lip):
        L = np.asarray(L); has = L > 0
        s._strip(face, v0, v1, mask=~has) if (~has).any() else None
        i = np.nonzero(has)[0]; m = len(i)
        if not m: return
        c = s.t0+(i+0.5)*s.d; a = s.t0+i*s.d; b = s.t0+((i+1) % s.n)*s.d
        H = v1-v0; e = 0.00035
        ln = L[i]*(H-2*e)
        lo = np.where(side == 0, v0+e, v1-e-ln); hi = np.where(side == 0, v0+e+ln, v1-e)
        R = s.rref(face)
        hw = np.broadcast_to(np.asarray(w)/2, (s.n,))[i] if np.ndim(w) else np.full(m, w/2)
        ho = (hw+lip)/R; hi_ = hw/R
        g = [ (a, v0, 0), (b, v0, 0), (b, v1, 0), (a, v1, 0),
              (c-ho, lo, 0), (c+ho, lo, 0), (c+ho, hi, 0), (c-ho, hi, 0),
              (c-hi_, lo+lip, d), (c+hi_, lo+lip, d), (c+hi_, hi-lip, d), (c-hi_, hi-lip, d) ]
        q = np.stack([s.P(face, np.asarray(t), np.broadcast_to(v, (m,)), np.full(m, dd)) for t, v, dd in g], 1)
        T = []
        for o0, o1 in ((0, 4), (4, 8)):
            for k in range(4):
                p0, p1, p2, p3 = o0+k, o0+(k+1) % 4, o1+(k+1) % 4, o1+k
                T += [[p0, p1, p2], [p0, p2, p3]]
        T += [[8, 9, 10], [8, 10, 11]]
        T = np.array(T)
        if s.sgn(face) < 0: T = T[:, ::-1]
        s._add(q, (np.arange(m)[:, None, None]*12+T[None]).reshape(-1, 3))

    def _glyphs(s, face, v0, v1, feats, d, lip):
        R = s.rref(face); sg = s.sgn(face); eps = 0.0004
        items = []
        for th, g in feats:
            o = g.buffer(lip, join_style='mitre', mitre_limit=2.0).intersection(sbox(-9, v0+eps, 9, v1-eps)).simplify(0.00004)
            x0, _, x1, _ = o.bounds
            items.append([th, g, o, th+min(sg*x0, sg*x1)/R, th+max(sg*x0, sg*x1)/R])
        cover = np.zeros(s.n, bool); spans = []
        for it in items:
            i0 = int(np.floor((it[3]-s.t0)/s.d-0.02)); i1 = int(np.ceil((it[4]-s.t0)/s.d+0.02))
            spans.append([i0, i1, [it]])
        spans.sort(key=lambda x: x[0]); M = []
        for sp in spans:
            if M and sp[0] < M[-1][1]: M[-1][1] = max(M[-1][1], sp[1]); M[-1][2] += sp[2]
            else: M.append(sp)
        if len(M) > 1 and M[-1][1]-s.n > M[0][0]:           # 跨越起点的合并
            z = M.pop(); a = M.pop(0)
            for it in a[2]: it[0] += 2*np.pi
            M.append([z[0], max(z[1], a[1]+s.n), z[2]+a[2]])
        for i0, i1, its in M:
            cover[np.arange(i0, i1) % s.n] = True
            thc = s.t0+(i0+i1)/2*s.d
            ub = sg*((s.t0+np.arange(i0, i1+1)*s.d)-thc)*R
            if sg < 0: ub = ub[::-1]
            rect = np.vstack([np.column_stack([ub, np.full(len(ub), v0)]), np.column_stack([ub[::-1], np.full(len(ub), v1)])])
            P_ = unary_union([affinity.translate(it[1], sg*(it[0]-thc)*R, 0) for it in its])
            O_ = unary_union([affinity.translate(it[2], sg*(it[0]-thc)*R, 0) for it in its])
            P_ = P_.intersection(O_.buffer(-lip*0.35)).buffer(0)
            O_ = O_.buffer(0)
            def put(loops, dep):
                t, pt = _tri(loops)
                th = thc+sg*pt[:, 0]/R
                # 让边界角度与网格角度严格一致
                k = (th-s.t0)/s.d; kr = np.round(k); sn = np.abs(k-kr) < 1e-7
                th = np.where(sn, s.t0+(kr % s.n)*s.d, th)
                s._add(s.P(face, th, pt[:, 1], dep(pt)), t)
            holes = []
            for p in _polys(O_): holes.append(_loops(p)[0][::-1])
            put([rect]+holes, lambda q: np.zeros(len(q)))
            for p in _polys(O_):                              # 字内孤岛保持原面
                for r in _loops(p)[1:]: put([r[::-1]], lambda q: np.zeros(len(q)))
            key = lambda q: np.round(q*1e9).astype(np.int64)
            top = set(); [top.update(map(tuple, key(l))) for p in _polys(O_) for l in _loops(p)]
            Pp = [p for p in _polys(P_) if p.area > 1e-9]
            for p in _polys(O_):
                L = _loops(p)
                for q in Pp:
                    if p.contains(q.representative_point()):
                        for l in _loops(q): L.append(l[::-1])
                put(L, lambda q: np.array([0.0 if tuple(k) in top else d for k in key(q)]))
            for q in Pp: put(_loops(q), lambda z: np.full(len(z), d))
        if (~cover).any(): s._strip(face, v0, v1, mask=~cover)

    def build(s):
        for face, bands in s.faces.items():
            a, b = s.span(face); v = a
            for v0, v1, kind, arg in sorted(bands, key=lambda x: x[0]):
                assert v0 >= v-1e-9 and v1 <= b+1e-9, (face, kind, v0, v1, v, b)
                if v0-v > 1e-7: s._strip(face, v, v0)
                else: v0 = v
                if kind == 'line':
                    m = (v0+v1)/2; s._strip(face, v0, m, 0, arg); s._strip(face, m, v1, arg, 0)
                elif kind == 'groove':
                    e = min(0.0015, (v1-v0)/6)
                    s._strip(face, v0, v0+e, 0, arg); s._strip(face, v0+e, v1-e, arg, arg); s._strip(face, v1-e, v1, arg, 0)
                elif kind == 'ticks': s._ticks(face, v0, v1, *arg)
                else: s._glyphs(face, v0, v1, *arg)
                v = v1
            if b-v > 1e-7: s._strip(face, v, b)
        # 四角倒圆
        b = s.b; an = np.linspace(0, np.pi/2, s.seg+1)
        def corner(cr, ch, sr, sh, rev):
            pr = cr+sr*b*np.cos(an); ph = ch+sh*b*np.sin(an)
            if rev: pr, ph = pr[::-1], ph[::-1]
            i = np.arange(s.n); a = s.t0+i*s.d; c = s.t0+((i+1) % s.n)*s.d
            for k in range(s.seg):
                f = lambda th, r, h: np.stack([r*np.sin(th), np.full_like(th, h), -r*np.cos(th)], -1)
                q = np.stack([f(a, pr[k], ph[k]), f(c, pr[k], ph[k]), f(c, pr[k+1], ph[k+1]), f(a, pr[k+1], ph[k+1])], 1)
                s._add(q, (np.arange(s.n)[:, None, None]*4+np.array([[0, 1, 2], [0, 2, 3]])[None]).reshape(-1, 3))
        corner(s.ro-b, s.h1-b, 1, 1, True)     # 上外
        corner(s.ro-b, s.h0+b, 1, -1, False)   # 下外
        corner(s.ri+b, s.h1-b, -1, 1, False)   # 上内
        corner(s.ri+b, s.h0+b, -1, -1, True)   # 下内
        m = weld(Mesh(np.vstack(s.V), np.vstack(s.F)), 2e-7)
        oe = open_edges(m)
        if oe: print('  ! 环体开放边', oe)
        return m
