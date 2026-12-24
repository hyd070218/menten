"""六合仪、三辰仪、四游仪全部机械零件的参数化建模。输出 {id: (Manifold, frame)}。

frame: 'world' 以仪心为原点的世界坐标；'polar' 极轴坐标系 (Y'=北天极, X'=东, Z'=赤道上中天点)。
"""
import numpy as np, json, os, manifold3d as m3
from engrave import Ring, text
from mesh import to_man, box, cyl, revolve, Mesh
from dims import D, DU, ROOT

I = json.load(open(os.path.join(ROOT, 'src', 'data', 'inscriptions.json'), encoding='utf8'))
L, S, Y = D['liuhe'], D['sanchen'], D['siyou']
PHI, EPS = np.radians(D['latitude']), np.radians(D['obliquity'])
Q = 1461                                     # 周天 365¼ 度 × 每度 4 分 = 1461，恰好闭合
HD = 2*np.pi/Q
rad = np.radians

def basis(ex, ey, ez):
    M = np.zeros((3, 4)); M[:, 0], M[:, 1], M[:, 2] = ex, ey, ez; return M
X, YY, Z = np.eye(3)
AXIS_X = basis(-Z, X, -YY)                   # 环轴 -> X'，θ=0 指北极
AXIS_Z = basis(X, Z, -YY)                    # 环轴 -> Z'，θ=0 指北极 (x_l=y_l×z_l = Z×(-Y)=X)
NEP = np.array([-np.sin(EPS), np.cos(EPS), 0]); ECX = np.array([np.cos(EPS), np.sin(EPS), 0])
AXIS_EC = basis(ECX, NEP, Z)                 # 黄道环：θ=180°-λ
WP = np.array([[1, 0, 0], [0, np.sin(PHI), np.cos(PHI)], [0, -np.cos(PHI), np.sin(PHI)]])  # 列向量为 X',Y',Z' 的世界坐标
def w2p(M): return M.transform(np.hstack([WP.T, np.zeros((3, 1))]))      # 世界 -> 极轴
def p2w(M): return M.transform(np.hstack([WP, np.zeros((3, 1))]))

NUM = '〇一二三四五六七八九'
def cn(n):
    if n == 0: return '初'
    h, t, o = n//100, n//10 % 10, n % 10
    s = ''
    if h: s += (NUM[h] if h > 1 else '')+'百'
    if t: s += (NUM[t] if t > 1 or h else '')+'十'
    elif h and o: s += '〇'
    if o: s += NUM[o]
    return s

def du_lengths(k):                            # 刻线层级：十度、五度、整度、四分
    k = np.asarray(k); q = np.abs(k)
    return np.where(q % 40 == 0, 1.0, np.where(q % 20 == 0, 0.82, np.where(q % 4 == 0, 0.6, 0.3)))

def scale_face(r, face, v0, side, count, height=0.010, numerals=None, numh=0.0075, th_of=None, wide=True):
    """标准刻度：双界线 + 四分度刻线 + 十度铭文。side=0 刻线自 v0 向外生长。"""
    g = 0.0009
    if side == 0:
        r.line(face, v0); r.ticks(face, v0+g, v0+g+height, du_lengths(count), 0); r.line(face, v0+2*g+height)
        a = v0+3*g+height; b = a+numh*1.35
    else:
        r.line(face, v0); r.ticks(face, v0-g-height, v0-g, du_lengths(count), 1); r.line(face, v0-2*g-height)
        b = v0-3*g-height; a = b-numh*1.35
    if numerals: r.glyphs(face, a, b, [(th, text(t, numh, 0, (a+b)/2, bold=0.016)) for th, t in numerals], d=0.0007, lip=0.0002)
    return (b if side == 0 else a)

def dome(r, h, n=40):
    a = np.linspace(0, np.pi/2, 7); return [(r*np.cos(t), h*np.sin(t)) for t in a]

def rivet(p, d, r, length, head=1.75, hh=0.55, both=False, n=36):
    """铆钉：自 p 沿 -d 方向钉入 length，外露半球头。"""
    R = r*head; H = r*hh*1.6
    prof = [(0, -length), (r, -length), (r, 0), (R, 0)]+[(R*np.cos(t), H*np.sin(t)) for t in np.linspace(0, np.pi/2, 7)[1:]]
    m = revolve(prof, n)
    if both: m = m+revolve([(0, 0), (R, 0)]+[(R*np.cos(t), H*np.sin(t)) for t in np.linspace(0, np.pi/2, 7)[1:]], n).rotate([180, 0, 0]).translate([0, -length, 0])
    return m.transform(align(d, p))

def align(d, p=(0, 0, 0)):
    d = np.asarray(d, float); d = d/np.linalg.norm(d)
    a = np.array([1, 0, 0]) if abs(d[0]) < 0.9 else np.array([0, 0, 1.0])
    x = np.cross(a, d); x /= np.linalg.norm(x); z = np.cross(x, d)
    return np.column_stack([x, d, z, np.asarray(p, float)])

def rod(p0, p1, r, n=32):
    p0, p1 = np.asarray(p0, float), np.asarray(p1, float); l = np.linalg.norm(p1-p0)
    return cyl(r, 0, l, n).transform(align(p1-p0, p0))

def sector_box(axis_basis, th, r0, r1, w, h0, h1, bevel=0.0):
    """环局部坐标里的径向方块：半径 r0..r1、切向宽 w、轴向 h0..h1。"""
    c = np.array([np.sin(th), 0, -np.cos(th)]); t = np.array([np.cos(th), 0, np.sin(th)])
    b = box((r0+r1)/2, (h0+h1)/2, 0, r1-r0, h1-h0, w, bevel)
    M = np.zeros((3, 4)); M[:, 0], M[:, 1], M[:, 2] = c, [0, 1, 0], np.cross(c, [0, 1, 0])
    m = b.transform(M)
    return m.transform(axis_basis) if axis_basis is not None else m
ID = basis(X, YY, Z)

def build():
    P = {}
    GAP = 0.00035                                       # 装配缝
    # ═════════════ 六合仪 ═════════════
    H, Me, E, B = L['horizon'], L['meridian'], L['equator'], L['bearing']
    h2 = H['h']/2; m0, m1 = Me['gap']/2, Me['gap']/2+Me['t']; e2 = E['h']/2
    r = Ring(H['ro'], H['ri'], -h2, h2, 1440, theta0=-np.pi/1440, bevel=0.0035, seg=3)
    r.line('outer', -0.0335, 0.0010, 0.0009); r.line('outer', 0.0335, 0.0010, 0.0009)
    k = np.arange(1440)
    r.ticks('outer', -0.0325, -0.0255, np.where(k % 60 == 30, 1.0, np.where(k % 20 == 10, 0.6, 0)), 0, w=0.0009, d=0.0009)
    r.glyphs('outer', -0.0245, 0.032, [(i*np.pi/12, text(c, 0.046, 0, 0.0035, bold=0.008)) for i, c in enumerate(I['directions24'])], d=0.0017, lip=0.0005)
    r.line('inner', -0.037, 0.0009, 0.0008); r.line('inner', 0.037, 0.0009, 0.0008)
    r.glyphs('inner', -0.0355, 0.0355, [(i*np.pi/6+rad(3.2), text(I['fenye'][c], 0.021, 0, 0, vertical=True)) for i, c in enumerate(I['shichen'])], d=0.0011, lip=0.00035)
    rm = (H['ro']+H['ri'])/2
    r.line('top', H['ri']+0.012, 0.0009, 0.0008); r.groove('top', rm-H['grooveW']/2, rm+H['grooveW']/2, H['grooveD']); r.line('top', H['ro']-0.012, 0.0009, 0.0008)
    hor = to_man(r.build())
    # 子午双环（极轴坐标系）
    def meridian(sign):
        a, b = (m0, m1) if sign > 0 else (-m1, -m0)
        r = Ring(Me['ro'], Me['ri'], a, b, Q, theta0=-HD/2, bevel=0.0028, seg=2)
        f = 'top' if sign > 0 else 'bottom'
        nums = [(i*10*4*HD, cn(i*10)) for i in range(0, 37)]
        v = scale_face(r, f, Me['ri']+0.0075, 0, np.arange(Q), 0.011, nums, 0.0088)
        r.line(f, v+0.0012); r.line(f, Me['ro']-0.009, 0.0009, 0.0008); r.line(f, Me['ro']-0.0115, 0.0007, 0.0006)
        return to_man(r.build()).transform(AXIS_X)
    me, mw = meridian(1), meridian(-1)
    # 天常赤道（百刻环）：0.6° 一格，24 小时 × 25 格（四大刻 24 格 + 一小刻 1 格）
    r = Ring(E['ro'], E['ri'], -e2, e2, 600, theta0=-np.pi/600, bevel=0.0028, seg=2)
    k = np.arange(600) % 25
    lens = np.where(k == 0, 1.0, np.where(k % 6 == 0, 0.72, 0.36))
    v = E['ri']+0.0055
    for f in ('top',):
        r.line(f, v); r.ticks(f, v+0.0009, v+0.0129, lens, 0, w=0.0008, d=0.0009); r.line(f, v+0.0138)
        feats = []
        a, b = v+0.0147, v+0.0357
        for i in range(24):
            c = I['shichen'][((i+1)//2) % 12]; th = rad(i*15-0) + rad(7.5)
            # i 偶数: 时正 (起于 i*15°)，奇数: 下一时初
            feats.append((th, text(c+('正' if i % 2 == 0 else '初'), 0.0165, 0, (a+b)/2-0.0012, gap=1.12)))
            for q in range(1, 5): feats.append((rad(i*15+3.6*q), text(NUM[q], 0.0062, 0, a+0.0042)))
        feats2 = [(t, g) for t, g in feats if g.bounds[3]-g.bounds[1] < 0.0075]
        feats1 = [(t, g) for t, g in feats if g.bounds[3]-g.bounds[1] >= 0.0075]
        r.glyphs(f, a, a+0.0074, feats2, d=0.0007, lip=0.0002)
        r.glyphs(f, a+0.0078, b+0.0076, [(t, __import__('shapely').affinity.translate(g, 0, 0.0078+0.0032)) for t, g in feats1], d=0.0012, lip=0.0003)
        r.line(f, E['ro']-0.006)
    r.line('outer', -e2+0.007); r.line('outer', e2-0.007); r.line('inner', -e2+0.007); r.line('inner', e2-0.007)
    feq = to_man(r.build())

    # —— 十字搭接（半搭榫）：地平环 × 子午环 于南北；赤道环 × 子午环 于上下中天；赤道环 × 地平环 于东西 ——
    hor_p = w2p(hor)
    rm = 0.806
    core = lambda rad_, hh, basis_: cyl(rad_, -hh, hh, 240).transform(basis_)
    # 地平环内半让位给子午环，子午环外半让位给地平环之外侧 —— 令子午环保留外半
    slotH = None
    M_solid = None
    for sgn, ring in ((1, me), (-1, mw)):
        a, b = (m0, m1) if sgn > 0 else (-m1, -m0)
        s = box(sgn*(m0+m1)/2, 0, 0, Me['t']+2*GAP, 2, 2)
        s = s-cyl(rm-GAP, -0.2, 0.2, 480).transform(np.hstack([WP.T, np.zeros((3, 1))]))     # 只切 r>rm（以铅垂轴计）
        s = s ^ box(0, 0, 0, 2, 0.2, 2).transform(np.hstack([WP.T, np.zeros((3, 1))]))
        slotH = s if slotH is None else slotH+s
    keepNS = lambda m: m
    hor_cut = hor_p-slotH
    cutM = (cyl(rm+GAP, -h2-GAP, h2+GAP, 480)-cyl(0.60, -h2-0.01, h2+0.01, 240)).transform(np.hstack([WP.T, np.zeros((3, 1))]))
    me, mw = me-cutM, mw-cutM
    rme = (Me['ri']+E['ro'])/2                           # 赤道 × 子午：子午环内缘开口容纳赤道环外半
    cutE = cyl(E['ro']+GAP, -e2-GAP, e2+GAP, 480)-cyl(rme-GAP, -e2-0.01, e2+0.01, 480)
    me, mw = me-cutE, mw-cutE
    slotE = (box(0, 0, 0, 2*m1+2*GAP, 0.3, 2)-box(0, 0, 0, 2*m0-2*GAP, 0.4, 3))-cyl(rme+0.0, -0.2, 0.2, 480)
    slotE = (box(0, 0, 0, 2*m1+2*GAP, 0.3, 2)-box(0, 0, 0, 2*m0-2*GAP, 0.4, 3)) ^ (cyl(1.0, -0.2, 0.2, 240)-cyl(rme+GAP, -0.3, 0.3, 480))
    feq_c = feq-slotE.scale([1, 1, 1])
    # 赤道环 × 地平环（东西点）
    rhe = (H['ri']+E['ro'])/2
    WT = np.hstack([WP.T, np.zeros((3, 1))])
    cutHE = cyl(E['ro']+GAP, -e2-GAP, e2+GAP, 480)-cyl(rhe-GAP, -0.2, 0.2, 480)
    hor_cut = hor_cut-(cutHE ^ box(0, 0, 0, 2, 0.2, 0.5))
    slotEq = (cyl(1.0, -h2-GAP, h2+GAP, 240)-cyl(rhe-0.0, -0.2, 0.2, 480)).transform(WT)
    # 赤道环外侧高于 rhe 部分在地平环体内由地平环开槽容纳，无须再切
    P['liuhe.horizon'] = (p2w(hor_cut), 'world')
    # 极枢座
    def bearing(sg):
        b = box(0, (B['r0']+B['r1'])/2, 0, Me['gap']-2*GAP*0.5, B['r1']-B['r0'], B['w'], 0.0012)
        b = b+cyl(B['boss'], 0.7115, B['r0']+0.004, 72, 0.0015)
        b = b+box(0, B['r0']-0.0015, 0, Me['gap']+0.030, 0.012, B['w']*0.82, 0.002)      # 抵住双环内缘的肩台
        b = b-cyl(B['bore'], 0.70, 0.85, 72)
        for z in (-0.032, 0.032): b = b-cyl(0.0052, -0.03, 0.03, 32).rotate([0, 0, 90]).translate([0, 0.770, z])
        return b if sg > 0 else b.rotate([180, 0, 0])
    shoulder = lambda sg: box(0, sg*(B['r0']-0.0015), 0, Me['gap']+0.031, 0.0128, B['w']*0.82+0.001)
    for sg, nm in ((1, 'n'), (-1, 's')): P['liuhe.bearing.'+nm] = (bearing(sg), 'polar')
    # 联距键 + 铆钉
    keys, holesM = None, None
    def addk(A, b): return b if A is None else A+b
    for th in [rad(a) for a in (38, 74, 142, 218, 251, 322)]:
        c = np.array([np.sin(th), 0, -np.cos(th)])
        kb = sector_box(AXIS_X, th, 0.782, 0.836, 0.034, -m0+0.0001, m0-0.0001, 0.0015)
        for rr in (0.795, 0.823):
            p = c*rr; q = AXIS_X[:, :3] @ (p+np.array([0, m1, 0])); q2 = AXIS_X[:, :3] @ (p-np.array([0, m1, 0]))
            kb = kb-rod(q, q2, 0.0050); holesM = addk(holesM, rod(q+[0.01, 0, 0], q2-[0.01, 0, 0], 0.0050))
            keys = addk(keys, rivet(q, X, 0.0050-0.00005, 2*m1, both=True))
        keys = addk(keys, kb)
    for sg in (1, -1):
        for z in (-0.032, 0.032):
            keys = addk(keys, rivet([m1, sg*0.770, z], X, 0.0051, 2*m1, both=True))
            holesM = addk(holesM, rod([m1+.01, sg*0.770, z], [-m1-.01, sg*0.770, z], 0.0052))
        me, mw = me-shoulder(sg), mw-shoulder(sg)
    # 搭接销
    pins = None; hp = None
    def wd(v): return WP.T @ np.asarray(v, float)
    for sg in (1, -1):
        for x in (-(m0+m1)/2, (m0+m1)/2):                 # 南北：自外弧面径向钉入
            p = wd([x, 0.0, sg*Me['ro']*1.0]); d = wd([0, 0, sg])
            pins = addk(pins, rivet(p-d*0.0004, d, 0.0055, 0.085)); hp = addk(hp, rod(p+d*0.02, p-d*0.0852, 0.0056))
        for x in (-(m0+m1)/2, (m0+m1)/2):                 # 上下中天：自赤道环内弧面径向钉入子午环
            p = np.array([x, 0, sg*E['ri']]); d = np.array([0, 0, -sg])
            pins = addk(pins, rivet(p, d, 0.0045, 0.055, hh=0.35)); hp = addk(hp, rod(p+d*0.02, p-d*0.0552, 0.0046))
        p = np.array([sg*E['ri'], 0, 0]); d = np.array([-sg, 0, 0])
        pins = addk(pins, rivet(p, d, 0.0050, 0.075, hh=0.35)); hp = addk(hp, rod(p+d*0.02, p-d*0.0752, 0.0051))
    P['liuhe.meridian.e'] = (me-holesM-hp, 'polar'); P['liuhe.meridian.w'] = (mw-holesM-hp, 'polar')
    P['liuhe.equator'] = (feq_c-hp, 'polar')
    P['liuhe.horizon'] = (P['liuhe.horizon'][0]-p2w(hp), 'world')
    P['liuhe.keys'] = (keys, 'polar'); P['liuhe.pins'] = (pins, 'polar')

    # ═════════════ 三辰仪 ═════════════
    So, En, Eq, Ec, Sl = S['solstitial'], S['equinoctial'], S['equator'], S['ecliptic'], S['sleeve']
    s0, s1 = So['gap']/2, So['gap']/2+So['t']
    south = np.arange(Q)-730; HS = np.pi-730.5*HD                 # 自南极起刻半周天
    def halfnums(step=10, ends=True):
        out = [(np.pi, '初')] if ends else []
        for i in range(1, 19 if ends else 18):
            out += [(np.pi+i*step*4*HD, cn(i*step)), (np.pi-i*step*4*HD, cn(i*step))]
        return out
    def solst(sign):
        a, b = (s0, s1) if sign > 0 else (-s1, -s0)
        r = Ring(So['ro'], So['ri'], a, b, Q, theta0=HS, bevel=0.0022, seg=2)
        f = 'top' if sign > 0 else 'bottom'
        v = scale_face(r, f, So['ri']+0.0045, 0, south, 0.0092, halfnums(ends=False), 0.0078)
        r.line(f, So['ro']-0.0055)
        return to_man(r.build()).transform(AXIS_Z)
    sa, sb = solst(1), solst(-1)
    r = Ring(En['ro'], En['ri'], -En['t']/2, En['t']/2, 720, bevel=0.0022, seg=2)
    for f in ('top', 'bottom'): r.line(f, En['ri']+0.0055); r.line(f, En['ro']-0.0055)
    en = to_man(r.build()).transform(AXIS_X)
    # 游旋赤道环：θ=180°-α
    xs = np.cumsum([0]+I['xiuEquatorial'][:-1]); xs = xs-xs[14]-I['equinoxInKui']   # 奎宿起点 = -2 度
    r = Ring(Eq['ro'], Eq['ri'], -Eq['h']/2, Eq['h']/2, Q, theta0=np.pi-HD/2, bevel=0.0022, seg=2)
    v0 = Eq['ri']+0.0042
    for f in ('top', 'bottom'):
        r.line(f, v0); r.ticks(f, v0+0.0009, v0+0.0105, du_lengths(np.arange(Q)), 0); r.line(f, v0+0.0114)
        a, b = v0+0.0123, Eq['ro']-0.0032
        rr = (Eq['ro']+Eq['ri'])/2; sg = 1 if f == 'top' else -1; F = []
        for i, nme in enumerate(I['xiuNames']):
            al = rad(xs[i]*DU); th = np.pi-al
            from shapely.geometry import box as sbox
            F.append((th, sbox(-0.0005, a+0.0006, 0.0005, b-0.0006)))
            w = I['xiuEquatorial'][i]*rad(DU)*rr
            du, fen = int(I['xiuEquatorial'][i]), int(round((I['xiuEquatorial'][i] % 1)*100))
            size = 0.0128; back = -1 if nme == '觜' else 1                    # 觜宿仅 5 分，字刻于界线之前
            off = 0.0088 if w > 0.018 else w/2
            cth = th-back*off/rr
            F.append((cth, text(nme, size, 0, (a+b)/2)))
            if w > 0.036:
                c1 = cn(du)+'度'; F.append((th-0.0205/rr, text(c1, 0.0046, 0, (a+b)/2, vertical=True)))
                if fen: F.append((th-0.0265/rr, text(cn(fen)+'分', 0.0046, 0, (a+b)/2, vertical=True)))
        r.glyphs(f, a, b, F, d=0.0010, lip=0.00025)
    eq = to_man(r.build())
    # 黄道双环：内弧面北环刻二十四节气、南环刻二十八宿
    c0, c1 = Ec['gap']/2, Ec['gap']/2+Ec['t']
    xe = np.cumsum([0]+I['xiuEcliptic'][:-1]); xe = xe-xe[14]-I['equinoxInKui']*1.07
    from shapely.geometry import box as sbox
    def eclip(sign):
        a, b = (c0, c1) if sign > 0 else (-c1, -c0)
        r = Ring(Ec['ro'], Ec['ri'], a, b, Q, theta0=np.pi-HD/2, bevel=0.0020, seg=2)
        f = 'top' if sign > 0 else 'bottom'
        v = Ec['ri']+0.0042; r.line(f, v); r.ticks(f, v+0.0009, v+0.0101, du_lengths(np.arange(Q)), 0); r.line(f, v+0.0110)
        r.line(f, Ec['ro']-0.005)
        lo, hi = a+0.0024, b-0.0024; mid = (lo+hi)/2; F = []
        if sign > 0:
            for i, t in enumerate(I['solarTerms']):
                th = np.pi-rad(i*15)
                F.append((th, sbox(-0.0005, lo+0.0006, 0.0005, hi-0.0006)))
                F.append((th-0.020/Ec['ri'], text(t[::-1], 0.0125, 0, mid)))     # 横刻，自右向左读
        else:
            for i, t in enumerate(I['xiuNames']):
                th = np.pi-rad(xe[i]*DU); w = I['xiuEcliptic'][i]*rad(DU)*Ec['ri']
                F.append((th, sbox(-0.0005, lo+0.0006, 0.0005, hi-0.0006)))
                off = min(0.011, w/2) if t != '觜' else -0.0085
                F.append((th-off/Ec['ri'], text(t, 0.0125, 0, mid)))
        r.glyphs('inner', lo-0.0002, hi+0.0002, F, d=0.0010, lip=0.00025)
        return to_man(r.build()).transform(AXIS_EC)
    ea, eb = eclip(1), eclip(-1)
    # 极毂与套轴
    def hub(sg):
        m = box(0, 0.677, 0, 0.074, 0.038, So['gap']-0.0003, 0.0015)
        m = m+cyl(Sl['flangeR'], 0.6965, 0.7075, 80, 0.0016)+cyl(Sl['ro'], 0.690, Sl['end'], 80, 0.0010)
        m = m-cyl(Sl['ri'], 0.62, 0.85, 64)
        return m if sg > 0 else m.rotate([180, 0, 0])
    hubs = {'n': hub(1), 's': hub(-1)}
    hubcut = None; hh = None; sp = None
    for sg in (1, -1):
        hubcut = addk(hubcut, box(0, sg*0.677, 0, 0.074+2*GAP, 0.038+2*GAP, 0.2)); 
        hubcut = addk(hubcut, cyl(Sl['flangeR']+GAP, 0.6962, 0.72, 80) if sg > 0 else cyl(Sl['flangeR']+GAP, 0.6962, 0.72, 80).rotate([180, 0, 0]))
        for x in (-0.026, 0.026):
            z = s1; q = np.array([x, sg*0.677, z])
            hh = addk(hh, rod(q+[0, 0, .01], q-[0, 0, 2*z+.01], 0.0042)); sp = addk(sp, rivet(q, Z, 0.00415, 2*z, both=True))
    fl = None
    for sg in (1, -1): fl = addk(fl, cyl(Sl['flangeR']+GAP, 0.6962, 0.72, 80) if sg > 0 else cyl(Sl['flangeR']+GAP, 0.6962, 0.72, 80).rotate([180, 0, 0]))
    fl = fl+(cyl(0.0133, 0.64, 0.75, 64)+cyl(0.0133, 0.64, 0.75, 64).rotate([180, 0, 0]))
    # 环间榫接：赤道环贯通；二至环、二分环于赤道处开内半口；黄道环抵接
    ra = (Eq['ro']+Eq['ri'])/2; g2 = Eq['h']/2
    cutInner = cyl(ra+GAP, -g2-GAP, g2+GAP, 480)-cyl(0.6, -0.1, 0.1, 240)
    sa, sb, en = sa-cutInner, sb-cutInner, en-cutInner
    shell = cyl(1, -0.05, 0.05, 240)-cyl(ra-GAP, -0.06, 0.06, 480)
    slots = (box(0, 0, (s0+s1)/2, 2, 0.1, So['t']+2*GAP)+box(0, 0, -(s0+s1)/2, 2, 0.1, So['t']+2*GAP)+box(0, 0, 0, En['t']+2*GAP, 0.1, 2)) ^ shell
    eq = eq-slots
    ringvol = lambda ro, ri, a, b, M: (cyl(ro+GAP, a-GAP, b+GAP, 480)-cyl(ri-GAP, a-0.01, b+0.01, 480)).transform(M)
    fullEq = ringvol(Eq['ro'], Eq['ri'], -g2, g2, ID)
    fullSol = ringvol(So['ro'], So['ri'], s0, s1, AXIS_Z)+ringvol(So['ro'], So['ri'], -s1, -s0, AXIS_Z)
    fullEn = ringvol(En['ro'], En['ri'], -En['t']/2, En['t']/2, AXIS_X)
    ea, eb = ea-fullEq-fullSol-fullEn, eb-fullEq-fullSol-fullEn
    en = en-hubcut; sa, sb = sa-fl, sb-fl
    sa, sb = sa-hh, sb-hh
    # 三辰仪联距键（二至环之间，避开黄赤道）
    for th in [np.pi+sg_*(k_+0.5)*40*HD for sg_ in (1, -1) for k_ in (3, 5, 12, 14)]:      # 取两个十度铭文之间，避免压字
        c = np.array([np.sin(th), 0, -np.cos(th)]); kb = sector_box(AXIS_Z, th, 0.664, 0.690, 0.022, -s0+0.0001, s0-0.0001, 0.0012)
        q = AXIS_Z[:, :3] @ (c*0.677+np.array([0, s1, 0])); q2 = AXIS_Z[:, :3] @ (c*0.677-np.array([0, s1, 0]))
        kb = kb-rod(q, q2, 0.0040); h_ = rod(q+[0, 0, .01], q2-[0, 0, .01], 0.0040); sa, sb = sa-h_, sb-h_
        sp = addk(sp, kb); sp = addk(sp, rivet(q, Z, 0.00395, 2*s1, both=True))
    for lam in [rad(a) for a in (24, 48, 72, 108, 132, 156, 204, 228, 252, 288, 312, 336)]:    # 黄道双环联距键
        th = np.pi-lam; c = np.array([np.sin(th), 0, -np.cos(th)]); M = AXIS_EC
        kb = sector_box(M, th, 0.679, 0.692, 0.016, -c0+0.0001, c0-0.0001, 0.001)
        q = M[:, :3] @ (c*0.6855+np.array([0, c1, 0])); q2 = M[:, :3] @ (c*0.6855-np.array([0, c1, 0])); n_ = M[:, 1]
        kb = kb-rod(q, q2, 0.0030); h_ = rod(q+n_*.01, q2-n_*.01, 0.0030); ea, eb = ea-h_, eb-h_
        sp = addk(sp, kb); sp = addk(sp, rivet(q, n_, 0.00295, 2*c1, both=True))
    for nm, m in hubs.items(): P['sanchen.hub.'+nm] = (m-hh, 'polar')
    P['sanchen.solstitial.a'] = (sa, 'polar'); P['sanchen.solstitial.b'] = (sb, 'polar')
    P['sanchen.equinoctial'] = (en, 'polar'); P['sanchen.equator'] = (eq, 'polar')
    P['sanchen.ecliptic.a'] = (ea, 'polar'); P['sanchen.ecliptic.b'] = (eb, 'polar'); P['sanchen.keys'] = (sp, 'polar')

    # ═════════════ 四游仪 ═════════════
    Rg, Pl, Sh, Tb = Y['ring'], Y['plate'], Y['shaft'], Y['tube']
    y0, y1 = Rg['gap']/2, Rg['gap']/2+Rg['t']
    def sy(sign):
        a, b = (y0, y1) if sign > 0 else (-y1, -y0)
        r = Ring(Rg['ro'], Rg['ri'], a, b, Q, theta0=HS, bevel=0.0022, seg=2)
        f = 'top' if sign > 0 else 'bottom'
        v = scale_face(r, f, Rg['ri']+0.0042, 0, south, 0.0105, halfnums(), 0.0088)
        r.line(f, v+0.001); r.line(f, Rg['ro']-0.0055)
        return to_man(r.build()).transform(AXIS_X)
    ya, yb = sy(1), sy(-1)
    def plate(sg):
        x0 = sg*(Pl['off']+Pl['t']/2)
        m = box(x0, 0, 0, Pl['t'], 2*Pl['half'], Pl['w'], 0.0016)
        m = m+cyl(0.040, -Pl['t']/2, Pl['t']/2, 96, 0.0016).rotate([0, 0, 90]).translate([x0, 0, 0])     # 中央圆毂
        m = m-cyl(Tb['trunnion']+0.0002, -0.02, 0.02, 48).rotate([0, 0, 90]).translate([x0, 0, 0])
        return m
    pa, pb = plate(1), plate(-1)
    keysY = None; hy = None
    for sg in (1, -1):
        for z in (-0.013, 0.013):
            q = np.array([y1, sg*0.6335, z]); hy = addk(hy, rod(q+[.01, 0, 0], q-[2*y1+.01, 0, 0], 0.0036))
            keysY = addk(keysY, rivet(q, X, 0.00355, 2*y1, both=True))
    for th in [rad(a) for a in (90, 270)]:                                # 卯酉处相连（《元史》“子午卯酉相连”）
        c = np.array([np.sin(th), 0, -np.cos(th)]); kb = sector_box(AXIS_X, th, 0.6245, 0.641, 0.030, -y0+0.0001, y0-0.0001, 0.0012)
        q = AXIS_X[:, :3] @ (c*0.6328+np.array([0, y1, 0])); q2 = AXIS_X[:, :3] @ (c*0.6328-np.array([0, y1, 0]))
        kb = kb-rod(q, q2, 0.0036); hy = hy+rod(q+[.01, 0, 0], q2-[.01, 0, 0], 0.0036)
        keysY = keysY+kb+rivet(q, X, 0.00355, 2*y1, both=True)
    P['siyou.ring.a'] = (ya-hy, 'polar'); P['siyou.ring.b'] = (yb-hy, 'polar')
    P['siyou.plate.a'] = (pa-hy, 'polar'); P['siyou.plate.b'] = (pb-hy, 'polar'); P['siyou.keys'] = (keysY, 'polar')
    def shaft(sg):
        m = box(0, 0.6345, 0, 2*Pl['off']-0.0003, 0.0185, 0.042, 0.0012)-hy
        m = m+cyl(0.0185, 0.6435, 0.6535, 56, 0.001)+cyl(Sh['r'], 0.640, Sh['r1'], 56, 0.0012)
        m = m-box(0, 0.8145, 0, 0.0052, 0.0092, 0.06)
        return m if sg > 0 else m.rotate([180, 0, 0])
    for sg, nm in ((1, 'n'), (-1, 's')):
        P['siyou.shaft.'+nm] = (shaft(sg), 'polar')
        w = (cyl(0.0215, 0.8028, 0.8078, 64, 0.0008, r_in=Sh['r']+0.0002)                        # 铜垫圈
             + m3.Manifold.hull_points(np.array([[x, y, z] for x in (-0.0024, 0.0024) for y, z in ((0.8102, -0.024), (0.8186, -0.024), (0.8102, 0.024), (0.8160, 0.024))])))
        P['siyou.wedge.'+nm] = (w if sg > 0 else w.rotate([180, 0, 0]), 'polar')
    # 窥管：外方内圆，沿 +Y'，绕 X' 俯仰
    s = Tb['s']; hl = Tb['half']
    t = box(0, 0, 0, s, 2*hl-0.004, s, 0.0016)
    for y in (hl-0.016, -hl+0.016): t = t+box(0, y, 0, s, 0.032, s+0.006, 0.0014)                  # 两端箍
    for y in (hl-0.075, -hl+0.075, 0.30, -0.30): t = t+box(0, y, 0, s, 0.010, s+0.004, 0.0012)
    t = t+box(0, 0, 0, s, 0.085, s+0.010, 0.002)                                                   # 中央加厚
    for sg in (1, -1):                                                                             # 圭首：指度尖
        t = t+m3.Manifold.hull_points(np.array([[x, sg*y, z] for x in (-s/2, s/2) for y, z in ((hl-0.030, s/2), (hl-0.030, s/2+0.014), (hl-0.0165, s/2+0.014), (hl, s/2+0.0025), (hl, s/2))]))
    bore = Tb['bore']
    t = t-cyl(bore, -0.7, 0.7, 72)
    for sg in (1, -1):
        cone = revolve([(0, hl-0.0032), (bore, hl-0.0032), (bore+0.0042, hl+0.001), (0, hl+0.001)], 72)
        t = t-(cone if sg > 0 else cone.rotate([180, 0, 0]))
    P['siyou.tube'] = (t, 'polar')
    tr = None
    for sg in (1, -1):
        c = cyl(Tb['trunnion'], s/2, Pl['off']+Pl['t']+0.0002, 48)+cyl(0.0175, Pl['off']+Pl['t']+0.0002, Pl['off']+Pl['t']+0.0052, 56, 0.0014)
        tr = addk(tr, c.rotate([0, 0, -90*sg]))
    P['siyou.trunnion'] = (tr, 'polar')
    return P

if __name__ == '__main__':
    import time; t = time.time(); P = build(); tot = 0
    for k, (m, fr) in P.items():
        tot += m.num_tri(); print(f'{k:24s} tri={m.num_tri():7d} genus={m.genus():4d} comps={len(m.decompose()):3d} vol={m.volume()*1e6:9.1f}cm³ {m.status()}')
    print('总三角形', tot, '用时 %.1fs' % (time.time()-t))
