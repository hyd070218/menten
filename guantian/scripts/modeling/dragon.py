"""飞龙柱：依紫金山明制浑仪实物照片的构图塑造。

局部坐标 (u, v, w)：u 指向仪心（水平向内），v 向上（v=0 为水趺顶面），w 为侧向。
构图要点（均可在实物照片中见到）：单足立于山石、尾缠立足后外卷上翘、脊背朝外成弓形、
颈部水平回环、龙首内视、鬃发外飘、前爪托举地平环。
"""
import numpy as np, sys, os, time
from sdf import *
from dims import D, CACHE

RC = D['base']['dragonR']*np.sqrt(2)                       # 立足点到仪心的水平距离
H = D['liuhe']['horizon']; VR0 = D['center'][1]-H['h']/2-D['base']['top']; VR1 = VR0+H['h']   # 地平环下、上缘的 v
def ring_u(r, w): return RC-np.sqrt(r*r-w*w)               # 地平环半径 r 处、侧偏 w 时的 u

TAIL = [(-.150,.640,-.012), (-.200,.690,-.010), (-.262,.655,-.002), (-.283,.560,.018), (-.222,.462,.052), (-.118,.405,.098), (.002,.392,.126), (.108,.425,.092), (.142,.505,.028), (.128,.605,.0)]
TAILR = [.009, .016, .023, .030, .037, .044, .052, .066, .086, .102]
BODY = [(.075,.725,-.008), (-.005,.900,0), (-.045,1.080,0), (-.022,1.250,0), (.072,1.375,0), (.212,1.432,0), (.355,1.425,0), (.472,1.432,-.022), (.552,1.482,-.082), (.552,1.558,-.142), (.470,1.628,-.150), (.360,1.672,-.102), (.268,1.705,-.045), (.222,1.752,-.008), (.250,1.800,0)]
BODYR = [.114, .119, .118, .113, .107, .102, .096, .083, .073, .069, .067, .067, .068, .070, .066]
TAILUP = [(0,1,.0), (-.5,.9,0), (-1,.6,0), (-1,-.2,0), (-.7,-.8,.2), (-.3,-.6,.75), (.1,-.3,1), (.5,-.3,.9), (.9,-.4,.3), (.7,-.2,.4)]                     # 尾：背鳍随卷势
RUMP = [(.128,.545,.010), (.118,.625,0)]; RUMPR = [.074, .100]                                                         # 躯干与尾分别扫掠再融合，避免样条自近处歧义
BODYUP = [(-.2,-1,0), (-.8,-.5,0), (-1,-.2,0), (-1,0,0), (-1,.1,0), (-1,.45,0), (-.5,1,0), (.0,1,0), (.0,1,0), (-.2,1,.1), (-.5,.9,.5), (-.2,.3,1), (.3,.7,.7), (.1,1,.2), (-.4,.9,0), (-1,.2,0), (-.9,.6,0)]
NA = 22                                                     # 环身鳞数（目测实物约 20~24）

def body_relief(amp=0.0056):
    sig = {}
    def rel(s, S, x, y, r, e):
        if 'c' not in sig: sig['c'] = np.concatenate([[0], np.cumsum(s.h/np.maximum((s.r[1:]+s.r[:-1])/2, .012))])
        b = (sig['c'][-1]-np.interp(S, s.s, sig['c']))/(2*np.pi)*NA*0.86      # 自首向尾
        th = np.arctan2(y, x); a = th/(2*np.pi) % 1.0
        belly = np.abs(np.abs(th)-np.pi); bw = 0.62                            # 腹侧夹角
        h = scales(b, a, NA)*amp*np.clip(r/0.1, .32, 1)
        yb = (b*0.62) % 1.0; ph = (0.25+0.75*yb**0.8)*np.clip((1-yb)*9, 0, 1)*amp*1.45*np.clip(r/0.1, .32, 1)
        t = ss(bw-0.035, bw+0.035, belly); groove = np.exp(-((belly-bw)/0.05)**2)*amp*0.7
        end = ss(0, .03, S)*ss(0, .02, s.L-S)
        return (h*t+ph*(1-t)-groove)*end
    return rel

def fin(sw, s0, s1, hgt=0.036, per=0.052, lean=1.05, k=0.004):
    """背鳍：火焰状连续鳍棘，向尾倾斜。"""
    def fn(p):
        S, x, y, r, e = sw.coords(p); z = x-r*0.94
        sc = np.clip(r/0.1, .30, 1.0); st = S+lean*np.clip(z, -.02, .08)
        q = (st/per) % 1.0; saw = np.where(q < .72, (q/.72)**1.5, ((1-q)/.28)**.8)          # 前缓后陡的棘
        env = ss(s0, s0+.10, S)*ss(0, .08, s1-S)
        H_ = hgt*sc*(0.34+0.86*saw)*env; tk = (0.0095*np.clip(1-z/np.maximum(H_*1.3, 1e-4), .18, 1)+0.0018)*np.clip(sc*1.2, .5, 1)
        rib = 0.0012*np.cos(2*np.pi*st/per*3)*(z > 0)
        d = np.maximum(np.maximum(np.abs(y)-tk-rib, (z-H_)*0.62), -(z+0.02)); return np.where(env < .02, .05, d)*0.85
    return Prim(sw.lo-.05, sw.hi+.05, fn, k)

def leg(pts, r, up=None, n=15, amp=.0030, k=.028, elbow=None):
    sw = Sweep(pts, r, up)
    def rel(s, S, x, y, rr, e):
        c = np.interp(S, s.s, s._c)/(2*np.pi)*n*.9; th = np.arctan2(y, x)/(2*np.pi) % 1
        return scales(c, th, n)*amp*np.clip(rr/.06, .45, 1.2)*ss(0, .03, S)*ss(0, .035, s.L-S)
    sw._c = np.concatenate([[0], np.cumsum(sw.h/np.maximum((sw.r[1:]+sw.r[:-1])/2, .012))]); return sw.prim(k, rel)

def flames(o, d, side, n=4, L=.10, r=.012, k=.006, fan=.8, curl=.7, seed=0):
    """肘后/腿根的火焰毛：一束渐细 S 形条带。"""
    rng = np.random.default_rng(seed); o, d, side = np.asarray(o, float), unit(d), unit(side); nrm = unit(np.cross(d, side)); out = []
    for i in range(n):
        f = (i/(max(n-1, 1))-.5)*fan; l = L*(1-.28*abs(f)*1.2)*rng.uniform(.85, 1.1); a = unit(d*np.cos(f)+side*np.sin(f)); b = np.cross(nrm, a)
        p = [o+side*f*r*2.2, o+a*l*.35+b*l*.10*curl+side*f*r*2, o+a*l*.7-b*l*.08*curl, o+a*l+b*l*.20*curl]
        def rel(s, S, x, y, rr, e): return .0012*np.cos(np.arctan2(y, x)*2)*0-0.0016*np.exp(-(y/(rr*.28+1e-5))**2)*(x > 0)*ss(0, .02, s.L-S)
        out.append(tube(p, [r, r*1.15, r*.8, r*.12], k, up=[nrm]*2, flat=(.62, 1.15), relief=rel))
    return out

def finger(p, r, talon=.045, k=.006, tdir=None):
    """带关节隆起的龙指与利爪。p: 指根→指尖折线；爪尖沿末段方向并下勾。"""
    p = [np.asarray(q, float) for q in p]; P = [tube(p, np.interp(np.linspace(0, 1, len(p)), [0, .5, 1], [r*1.12, r*.92, r*.86]), k)]
    for q in p[1:-1]: P.append(ellipsoid(q, (r*1.18,)*3, k))
    P.append(ellipsoid(p[-1], (r*1.12,)*3, k*.7)); d = unit(p[-1]-p[-2]); t = unit(tdir) if tdir is not None else unit(d+np.array([0, -.8, 0])); a = p[-1]
    P.append(tube([a-d*r*.2, a+d*talon*.35, a+(d*.75+t*.35)*talon*.75, a+(d*.65+t*.85)*talon], [r*.86, r*.74, r*.46, r*.05], .0025)); return P

def grip_paw(w, wrist, sg=1):
    """托举地平环的前爪：掌心抵住环底，四趾扣外弧面，拇趾扣内弧面。"""
    um = ring_u(.806, w); uo = ring_u(H['ro'], w); ui = ring_u(H['ri'], w); c = np.array([um-.016, VR0-.040, w]); wr = np.asarray(wrist, float); P = []
    rd = unit([RC-um, 0, -w]); tg = np.array([rd[2], 0, -rd[0]])*(1 if w >= 0 else 1)            # rd: 指向环心；tg: 环切向
    P.append(ellipsoid(c, (.050, .029, .046), .012, np.column_stack([rd, [0, 1, 0], np.cross(rd, [0, 1, 0])])))
    P.append(tube([wr, wr*.45+c*.55-[0, .012, 0], c-[0, .008, 0]], [.034, .031, .034], .016))
    for i, f in enumerate((-1.5, -.5, .5, 1.5)):
        o = c-rd*.026+tg*f*.021; e = c+tg*f*.031; q = e-rd*(um-uo+.004+.024); q = np.array([q[0], VR0-.004, q[2]])
        g = q+np.array([0, .046-.006*abs(f), 0])-rd*.001; P += finger([o, (o+q)/2+np.array([0, -.012, 0])-rd*.008, q-rd*.004, g], .0112, .040, .006, tdir=rd*1.2+np.array([0, .15, 0]))
    o = c+rd*.036; q = c+rd*(ui-um+.016+.020); q = np.array([q[0], VR0-.004, q[2]]); P += finger([o, (o+q)/2+np.array([0, -.010, 0]), q, q+np.array([0, .036, 0])], .0118, .036, .006, tdir=-rd+np.array([0, .1, 0]))
    return P

def open_paw(c, fwd, up, r=.0125, sc=1.0, spread=1.05, curl=.45):
    """张开的五爪（后足）。"""
    c = np.asarray(c, float); f = unit(fwd); u = unit(np.asarray(up)-f*np.dot(up, f)); s = np.cross(f, u); P = [ellipsoid(c, (.040*sc, .026*sc, .042*sc), .014, np.column_stack([f, u, s]))]
    for i, a in enumerate((-1.0, -.36, .30, .95)):
        a *= spread*.72; d = f*np.cos(a)+s*np.sin(a); b = c+d*.030*sc; P += finger([b, b+d*.036*sc+u*.014*sc, b+d*.066*sc+u*(.006+.01*curl)*sc, b+d*.090*sc+u*(.022*curl)*sc], r*sc, .046*sc, .006, tdir=u*curl*1.6+d*.2)
    d = -f*.75+s*.55; b = c+d*.022*sc; P += finger([b, b+d*.030*sc+u*.010*sc, b+d*.052*sc+u*.018*sc], r*.95*sc, .038*sc, .006, tdir=u*1.2)
    return P

def body_prims():
    sw = Sweep(RUMP+BODY, RUMPR+BODYR, BODYUP, step=.0025); P = [sw.prim(.01, body_relief(), pad=.008)]; P.append(fin(sw, .16, sw.L-.13, .046, .056))
    tl = Sweep(TAIL, TAILR, TAILUP, step=.0025); P.append(tl.prim(.030, body_relief(), pad=.008)); P.append(fin(tl, .05, tl.L-.10, .046, .050))
    P += flames((-.150, .640, -.012), (.75, -.65, 0), (.6, .7, 0), 5, .085, .0105, .006, 1.5, .8, 3)         # 尾焰
    # —— 后足：立足 ——
    P.append(leg([(.070,.745,.030), (.050,.640,.018), (.016,.520,.004), (.0,.400,0), (.0,.300,0), (.0,.238,0)], [.098, .090, .070, .056, .050, .047], n=14, k=.030))
    c = np.array([0, .214, 0]); P.append(ellipsoid(c+[.004, .002, 0], (.062, .026, .058), .016))
    for a in (0, 1.05, -1.05, 2.35, -2.35):
        d = np.array([np.cos(a), 0, np.sin(a)]); b = c+d*.040; P += finger([b, b+d*.026+[0, .010, 0], b+d*.052+[0, -.004, 0], b+d*.066+[0, -.024, 0]], .0135, .036, .007, tdir=(0, -1, 0))
    # —— 后足：抬足（大腿高隆）——
    P.append(leg([(.060,.800,-.045), (.165,.905,-.098), (.268,.982,-.122), (.352,.940,-.132), (.408,.838,-.134), (.448,.742,-.134), (.505,.690,-.134), (.560,.712,-.134)], [.094, .098, .090, .076, .058, .046, .041, .036], [(0, 0, -1)]*2, n=15, k=.034))
    P += open_paw((.598, .744, -.134), (.62, .78, 0), (-.75, .6, 0), .0135, 1.08)
    P += flames((.455, .725, -.134), (-.25, -1, -.1), (1, -.2, 0), 4, .10, .0125, .008, 1.2, .8, 5)
    P += flames((.100, .860, -.130), (-.6, .55, -.35), (.4, .9, 0), 4, .13, .013, .008, .9, .9, 6)
    # —— 前足 ——
    w1 = .112; g1 = ring_u(.806, w1); wr1 = (g1-.052, VR0-.118, w1+.004)
    P.append(leg([(.330,1.432,.050), (.425,1.440,.120), (.520,1.462,.158), (.590,1.532,.156), (.636,1.605,.140), wr1], [.076, .066, .054, .048, .043, .037], n=13, k=.026)); P += grip_paw(w1, wr1)
    P += flames((.545, 1.462, .172), (.35, -.65, .5), (.8, .5, 0), 4, .105, .0115, .007, 1.2, .8, 8)
    w2 = -.395; g2 = ring_u(.806, w2); wr2 = (g2-.075, VR0-.100, w2+.012)
    P.append(leg([(.310,1.432,-.045), (.318,1.458,-.150), (.372,1.480,-.250), (.485,1.540,-.328), (.605,1.612,-.366), wr2], [.076, .064, .053, .047, .043, .036], n=13, k=.026)); P += grip_paw(w2, wr2)
    P += flames((.360, 1.468, -.268), (-.45, -.35, -.75), (.8, -.5, 0), 4, .110, .0115, .007, 1.2, .8, 9)
    # —— 肩、胯火焰飘带（实物肩部可见）——
    def ribbon(pts, r, n): return tube(pts, r, .005, up=[n]*2, flat=(.55, 1.2))
    for sg in (1, -1):
        def R(S0, a, dS, da, lift=.004):
            i = [int(np.clip(np.searchsorted(sw.s, sw.L-(S0+dS*t)), 0, len(sw.s)-1)) for t in np.linspace(0, 1, 7)]; q = []
            for j, t in zip(i, np.linspace(0, 1, 7)):
                an = sg*(a+da*np.sin(t*np.pi*1.6)+.25*t); q.append(sw.C[j]+(sw.N[j]*np.cos(an)+sw.B[j]*np.sin(an))*(sw.r[j]+lift))
            return q
        for S0, a, dS, da, r in ((.74, 1.55, .30, .42, .013), (.78, 1.05, .22, .36, .011), (.72, 2.0, .20, .3, .010), (1.42, 1.5, .26, .40, .012), (1.46, 1.0, .20, .34, .010)):
            q = R(S0, a, dS, da); P.append(tube(q, [r*.7, r*1.2, r*1.05, r*.9, r*.7, r*.45, r*.1], .004, flat=(.8, 1.0)))
    # 让出地平环体积（含 0.6mm 贴合间隙）
    def ring(p):
        r = np.hypot(RC-p[:, 0], p[:, 2]); q = np.column_stack([np.abs(r-(H['ro']+H['ri'])/2)-(H['ro']-H['ri'])/2-.0006, np.abs(p[:, 1]-(VR0+VR1)/2)-H['h']/2-.0006]); return np.minimum(q.max(1), 0)+np.linalg.norm(np.maximum(q, 0), axis=1)
    P.append(Prim((.6, VR0-.01, -.6), (.95, VR1+.01, .4), ring, .0008, 's'))
    def pad(p):                                                          # 环底正下方只留掌心接触，其余切出净空
        r = np.hypot(RC-p[:, 0], p[:, 2]); return np.maximum(np.abs(r-(H['ro']+H['ri'])/2)-(H['ro']-H['ri'])/2-.004, np.abs(p[:, 1]-VR0)-.005)
    P.append(Prim((.6, VR0-.01, -.6), (.95, VR0+.01, .4), pad, .002, 's'))
    return P

if __name__ == '__main__':
    h = float(sys.argv[1]) if len(sys.argv) > 1 else .004; tgt = int(sys.argv[2]) if len(sys.argv) > 2 else 150000; t = time.time()
    V, N, F = polygonize(body_prims(), h); V, N, F, c = largest(V, N, F); print('高模', len(V), len(F), '连通块', c, '%.1fs' % (time.time()-t))
    v, n, f, i = decimate(V, N, F, tgt); print('低模', len(f), '%.1fs' % (time.time()-t))
    np.savez(CACHE+'/dragon_body_prev.npz', v=v, n=n, f=f, frame='raw')
