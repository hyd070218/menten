"""水趺基座、五方墩、龙柱山石座、鳌云柱、四云山。依实物照片造型；鳌首细节为推测性塑造。"""
import numpy as np, sys, os, time, manifold3d as m3
from sdf import *
from mesh import box, Mesh, to_man, from_man
from dims import D, CACHE
B = D['base']; TOP = B['top']

# ═════ 1. 田字水趺（机加工/铸造硬表面） ═════
def frame():
    h, w, bh, cs = B['half'], B['beamW'], B['beamH'], B['cornerS']; y = TOP-bh/2; L = 2*h; bv = .003; m = None
    add = lambda a, b: b if a is None else a+b
    for s in (1, -1):
        m = add(m, box(0, y, s*(h-w/2), L-.02, bh, w, bv)); m = m+box(s*(h-w/2), y, 0, w, bh, L-.02, bv)
    m = m+box(0, y, 0, L-.1, bh-.004, w, bv)+box(0, y, 0, w, bh-.004, L-.1, bv)
    # 梁上下线脚
    for s in (1, -1):
        for yy, hh, o in ((TOP-.007, .014, .006), (TOP-bh+.008, .016, .008)):
            m = m+box(0, yy, s*(h-w/2), L-.03, hh, w+2*o, .0025)+box(s*(h-w/2), yy, 0, w+2*o, hh, L-.03, .0025)
    for yy, hh, o in ((TOP-.007, .013, .005), (TOP-bh+.008, .015, .006)):
        m = m+box(0, yy, 0, L-.2, hh, w+2*o, .0025)+box(0, yy, 0, w+2*o, hh, L-.2, .0025)
    # 四角与中央方台
    cc = [(sx*(h-cs/2), sz*(h-cs/2)) for sx in (1, -1) for sz in (1, -1)]+[(0, 0)]
    for x, z in cc:
        for y0, y1, o in ((TOP-.150, TOP-.128, .012), (TOP-.128, TOP-.020, -.004), (TOP-.020, TOP+.008, .010)): m = m+box(x, (y0+y1)/2, z, cs+2*o, y1-y0+.002, cs+2*o, .003)
    # 水槽：四周贯通、十字相连，角部绕龙柱座外侧
    cw, cd = B['channelW'], B['channelD']; ch = None; r = h-.030
    for s in (1, -1):
        ch = add(ch, box(0, TOP+.02, s*(h-w/2), 2*(h-cs)+.004, .04+2*cd, cw, .004)); ch = ch+box(s*(h-w/2), TOP+.02, 0, cw, .04+2*cd, 2*(h-cs)+.004, .004)
        ch = ch+box(0, TOP+.02, s*(h/2+.03), cw, .04+2*cd, h-cs/2-.19, .004)+box(s*(h/2+.03), TOP+.02, 0, h-cs/2-.19, .04+2*cd, cw, .004)
    for sx in (1, -1):
        for sz in (1, -1):                                                        # 角台浅槽沟通两向水槽
            c = h-cs/2; o = cs/2-.026
            ch = ch+box(sx*(c+o), TOP+.012, sz*(c-.0), .014, .032, cs-.05, .002)+box(sx*c, TOP+.012, sz*(c+o), cs-.05, .032, .014, .002)
            ch = ch+box(sx*(h-cs+.012), TOP+.0, sz*(h-w/2), .06, .02, .014, .002)+box(sx*(h-w/2), TOP+.0, sz*(h-cs+.012), .014, .02, .06, .002)
    m = m-ch
    return m

# ═════ 2. 梁侧浮雕：二维笔触 → 高度场 ═════
class Relief:
    def __init__(s, L, H, px=.00115): s.L, s.H, s.px = L, H, px; s.nx, s.ny = int(L/px)+1, int(H/px)+1; s.Z = np.zeros((s.nx, s.ny))
    def dab(s, P, r, hk=.75, base=0.0):
        P = np.atleast_2d(P); r = np.broadcast_to(r, len(P))
        for (x, y), q in zip(P, r):
            i0, i1 = int((x-q+s.L/2)/s.px), int((x+q+s.L/2)/s.px)+2; j0, j1 = int((y-q+s.H/2)/s.px), int((y+q+s.H/2)/s.px)+2
            i0, j0 = max(i0, 0), max(j0, 0); i1, j1 = min(i1, s.nx), min(j1, s.ny)
            if i0 >= i1 or j0 >= j1: continue
            X = np.arange(i0, i1)*s.px-s.L/2-x; Y = np.arange(j0, j1)*s.px-s.H/2-y; z = np.sqrt(np.maximum(q*q-X[:, None]**2-Y[None]**2, 0))*hk+base*(X[:, None]**2+Y[None]**2 < q*q)
            s.Z[i0:i1, j0:j1] = np.maximum(s.Z[i0:i1, j0:j1], z)
    def stroke(s, pts, r, hk=.75, base=0.0, n=None):
        P = np.column_stack([np.asarray(pts, float), np.zeros(len(pts))]); L = np.linalg.norm(np.diff(P, axis=0), axis=1).sum(); n = n or max(int(L/.0009), 6)
        C, u, _ = spline(P, n); s.dab(C[:, :2], np.interp(u, np.linspace(0, len(pts)-1, len(np.atleast_1d(r))), np.atleast_1d(r)), hk, base); return C[:, :2]
    def spiral(s, c, r, d=1, turn=1.6, w=.0032, a0=0.0, hk=.9):
        t = np.linspace(0, 1, 90); a = a0+d*turn*2*np.pi*t; q = r*(1-.86*t); s.dab(np.column_stack([c[0]+q*np.cos(a), c[1]+q*np.sin(a)]), w*(1-.35*t), hk, .0008)
    def cloud(s, x, y, k=1.0, d=1):
        for ox, oy, r, dd, a in ((0, .006, .0125, 1, -1.6), (-.0155, -.002, .0095, -1, -1.4), (.0155, -.002, .0095, 1, -1.7)): s.spiral((x+d*ox*k, y+oy*k), r*k, dd*d, 1.5, .0031*k, a)
        s.stroke([(x-d*.02*k, y-.010*k), (x+d*.02*k, y-.013*k), (x+d*.055*k, y-.007*k), (x+d*.085*k, y-.012*k)], [.003*k, .0042*k, .003*k, .0008], .9)
        s.stroke([(x+d*.018*k, y+.006*k), (x+d*.045*k, y+.011*k), (x+d*.072*k, y+.006*k)], [.003*k, .003*k, .0008], .9)
    def dragon(s, x, y, d=1, k=1.0):
        t = np.linspace(0, 1, 9); px = -.20+.36*t; py = .017*np.sin(t*2*np.pi*1.55+.5)*(1-.25*t); f = lambda q: [(x+d*a*k, y+b*k) for a, b in q]
        body = s.stroke(f(zip(px, py)), np.array([.002, .0045, .0075, .0098, .0110, .0112, .0105, .0095, .0085])*k, .62, .0035); n = len(body)
        T = np.gradient(body, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True); N = np.column_stack([-T[:, 1], T[:, 0]])*d; rr = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, 9), [.002, .0045, .0075, .0098, .0110, .0112, .0105, .0095, .0085])*k
        for i in range(int(n*.08), n-8, 7):                                         # 鳞与背鳍
            for q in (-.55, 0., .55): s.dab(body[i]+N[i]*rr[i]*(q+.12*(i//7 % 2)), .0021*k, .5, rr[i]*.62*np.sqrt(max(1-q*q, .1))+.0026)
            s.stroke([body[i]+N[i]*rr[i]*.8, body[i]+N[i]*rr[i]*1.55-T[i]*d*d*.003*k], [.0018*k, .0006], .8, .0015, 6)
        h = body[-1]; H = lambda *q: [(h[0]+d*a*k, h[1]+b*k) for a, b in q]
        s.stroke(H((-.002, 0), (.012, .003), (.028, .002), (.036, .006)), np.array([.0115, .0110, .0068, .0062])*k, .62, .0045); s.stroke(H((.006, -.008), (.018, -.012), (.029, -.010)), np.array([.0052, .0044, .003])*k, .7, .003)
        s.dab(H((.013, .0085)), .0032*k, 1, .0085); s.stroke(H((.004, .010), (-.010, .020), (-.028, .021), (-.038, .026)), np.array([.003, .0026, .002, .0007])*k, 1, .003)
        for a in (-.004, .002, .008): s.stroke(H((-.004, a), (-.018, a-.006), (-.030, a+.002), (-.044, a-.006)), np.array([.0036, .0032, .0024, .0006])*k, .9, .0035)
        s.stroke(H((.034, .006), (.044, -.002), (.040, -.014), (.050, -.018)), np.array([.0018, .0016, .0013, .0006])*k, 1, .001)
        for q, a, l in ((.80, -1.0, 1), (.70, .9, .9), (.40, -1.0, 1), (.33, .9, .85)):  # 四足三爪可辨
            i = int(q*n); b = body[i]; o = np.array([d*k, k]); e1 = b+np.array([.010, a*.013])*o*l; e2 = b+np.array([.030, a*.016])*o*l; s.stroke([b, e1, e2], np.array([.0065, .0046, .0034])*k, .7, .002)
            for g in (-.7, 0, .7): s.stroke([e2, e2+np.array([.009*np.cos(g), .009*np.sin(g)])*o], np.array([.0026, .0007])*k, 1, .001, 7)
    def beast(s, x, y, d=1, k=1.0):
        """奔马形瑞兽（海马）：肩生火焰。"""
        f = lambda *q: [(x+d*a*k, y+b*k) for a, b in q]
        s.stroke(f((-.036, .004), (-.012, .001), (.014, .003), (.030, .008)), np.array([.0130, .0105, .0118, .0120])*k, .62, .003); s.stroke(f((.030, .010), (.044, .021), (.052, .027)), np.array([.0098, .0072, .0062])*k, .68, .003)
        s.stroke(f((.050, .028), (.062, .024), (.071, .018)), np.array([.0066, .0050, .0038])*k, .7, .004); s.stroke(f((.050, .032), (.047, .039)), np.array([.0026, .0008])*k, 1, .004); s.dab(f((.058, .027)), .0016*k, 1, .0085)
        for q in ((.030, .000, .048, -.010, .064, -.004, .072, -.010), (.022, -.004, .034, -.018, .050, -.022, .058, -.028), (-.040, .000, -.052, -.012, -.070, -.012, -.080, -.020), (-.032, -.004, -.036, -.018, -.054, -.024, -.062, -.031)):
            s.stroke(f(*[(q[i], q[i+1]) for i in range(0, 8, 2)]), np.array([.0078, .0046, .0033, .0034])*k, .7, .002)
        for a in range(4): s.stroke(f((.044-.006*a, .026-.003*a), (.032-.008*a, .031-.003*a), (.022-.009*a, .028-.004*a)), np.array([.0034, .0028, .0007])*k, 1, .004)
        for a in (-.4, 0, .4): s.stroke(f((-.046, .008), (-.062, .018+.01*a), (-.076, .014+.018*a), (-.092, .022+.020*a)), np.array([.0042, .0036, .0026, .0007])*k, .9, .002)
        for a in (0, 1): s.stroke(f((.024-.02*a, .012), (.012-.02*a, .022), (.004-.02*a, .019), (-.008-.02*a, .029)), np.array([.0036, .0030, .0024, .0007])*k, 1, .003)
    def mesh(s, tgt, thick=.004, border=.004):
        x = np.arange(s.nx)*s.px-s.L/2; y = np.arange(s.ny)*s.px-s.H/2; e = np.minimum(np.minimum(x+s.L/2, s.L/2-x)[:, None], np.minimum(y+s.H/2, s.H/2-y)[None])
        from scipy.ndimage import gaussian_filter
        rng = np.random.default_rng(3); Z = gaussian_filter(s.Z, .7); bg = gaussian_filter(rng.standard_normal(s.Z.shape), 3.5)*.0011*(Z < .0008); Z = (Z+bg)*ss(0, border, e)
        X, Y = np.meshgrid(x, y, indexing='ij'); V = np.column_stack([X.ravel(), Y.ravel(), Z.ravel()]); I = np.arange(s.nx*s.ny).reshape(s.nx, s.ny)
        a, b, c, d = I[:-1, :-1].ravel(), I[1:, :-1].ravel(), I[1:, 1:].ravel(), I[:-1, 1:].ravel(); F = np.vstack([np.column_stack([a, b, c]), np.column_stack([a, c, d])])
        gx, gy = np.gradient(Z, s.px); N = np.column_stack([-gx.ravel(), -gy.ravel(), np.ones(gx.size)]); N /= np.linalg.norm(N, axis=1, keepdims=True)
        # 封底，保持水密
        rim = np.concatenate([I[:, 0], I[-1, 1:], I[-2::-1, -1], I[0, -2:0:-1]]); n0 = len(V); BV = V[rim].copy(); BV[:, 2] = -thick; cc = np.array([[0, 0, -thick]]); m = len(rim); j = np.arange(m); k = (j+1) % m
        V = np.vstack([V, BV, cc]); N = np.vstack([N, np.tile([0, 0, -1.], (m+1, 1))]); F = np.vstack([F, np.column_stack([rim[j], n0+j, rim[k]]), np.column_stack([rim[k], n0+j, n0+k]), np.column_stack([n0+k, n0+j, np.full(m, n0+m)])])
        return V, N, F

def panel_outer():
    r = Relief(1.84, .096); r.dab([(0, 0)], .0165, .72, .002); r.spiral((0, 0), .0105, 1, 1.4, .0026, 0, 1.2)
    for a in np.linspace(0, 2*np.pi, 9)[:-1]: r.stroke([(.019*np.cos(a), .019*np.sin(a)), (.026*np.cos(a+.25), .026*np.sin(a+.25)), (.033*np.cos(a+.1), .033*np.sin(a+.1))], [.0032, .0026, .0006], 1, .001)
    for d in (1, -1):
        r.dragon(-d*.245, .002, d, 1.0); r.cloud(-d*.105, -.024, .72, d); r.cloud(-d*.115, .026, .66, -d); r.cloud(-d*.335, .027, .74, d); r.cloud(-d*.300, -.029, .62, -d)
        r.beast(-d*.655, .000, d, 1.02); r.cloud(-d*.555, .026, .74, -d); r.cloud(-d*.545, -.026, .70, d); r.cloud(-d*.800, -.016, .92, d); r.cloud(-d*.795, .027, .64, -d); r.cloud(-d*.885, .012, .60, d)
    return r
def panel_scroll():
    """缠枝卷草纹。"""
    r = Relief(.80, .092); n = 8; p = .80/n; x = np.linspace(-.385, .385, 60); r.stroke(np.column_stack([x, .018*np.sin((x+.4)/p*np.pi)]), .0034, .9, .001, 900)
    for i in range(n):
        c = -.4+p*(i+.5); s = 1 if i % 2 == 0 else -1; r.spiral((c, -s*.010), .0245, s, 1.75, .0038, -s*np.pi/2+np.pi*(s < 0)*0, .95)
        for a, l in ((.4, .024), (1.2, .028), (2.0, .026), (2.7, .022)):
            b = np.array([c+.024*np.cos(a), -s*.010-s*.024*np.sin(a)*-1*(-1)]); q = b+np.array([l*np.cos(a)*.9, -s*l*np.sin(a)*.55]); r.stroke([b, (b+q)/2+[.003, 0], q], [.0030, .0052, .0007], .8, .001)
        for a in np.linspace(0, 2*np.pi, 6)[:-1]: r.dab([(c+.0052*np.cos(a), -s*.010+.0052*np.sin(a))], .0036, .9, .002)
    return r

# ═════ 3. 五方墩（须弥座式莲瓣足） ═════
FH = TOP-.150
def foot_prims():
    prof = np.array([[0, .250], [.028, .250], [.031, .240], [.042, .240], [.118, .186], [.124, .192], [.146, .192], [.150, .160], [.158, .152], [FH-.075, .152], [FH-.066, .160], [FH-.052, .160], [FH-.046, .168], [FH+.002, .168]])
    def fn(p):
        x, z, y = p[:, 0], p[:, 2], p[:, 1]; s = np.interp(y, prof[:, 0], prof[:, 1]); m = np.maximum(np.abs(x), np.abs(z)); d = (m-s)*.80
        t = np.where(np.abs(x) > np.abs(z), z, x)                                     # 沿边坐标
        def petals(y0, y1, n, a, up):
            q = np.clip((y-y0)/(y1-y0), 0, 1); q = q if up else 1-q; u = t/(2*s)*n; f = np.abs((u+(n % 2)*.5) % 1.0-.5)*2     # 0 中线 1 边界
            w = np.sqrt(np.clip(1-np.clip((q-.45)/.55, 0, 1)**2, 0, 1)); e = np.clip((w-f)*3.2, 0, 1); inn = np.clip((w*.72-f)*4, 0, 1)
            return a*(e**.6-.42*inn+.30*np.exp(-(f/.10)**2)*(q < .72))*ss(y0-.001, y0+.004, y)*ss(y1+.001, y1-.004, y)
        d = d-petals(.043, .118, 7, .0100, False)
        d = smax(d, y-(FH+.004), .001); return smax(d, -y, .0015)
    return [Prim((-.27, -.003, -.27), (.27, FH+.01, .27), fn, .001)]

# ═════ 4. 龙柱山石座 ═════
def ridge_lump(c, n, R, k=.010, wave=.020, amp=.0052, tilt=.0, seed=0):
    """云石：兜帽状石叶。弧褶以石叶下缘为心向上层层外扩，下部中缝内凹（云山与山石座的基本母题）。"""
    c, n = np.asarray(c, float), unit(n); u = unit(np.array([0, 1, 0])-n*n[1]+np.cross(n, [0, 1, 0])*tilt); t = np.cross(u, n); M = np.column_stack([t, u, n]); R = np.asarray(R, float); m = R.max()*1.15
    def fn(p):
        q = (p-c)@M; x, y, z = q[:, 0], q[:, 1], q[:, 2]; x = x*(1+.22*np.clip(y/R[1], -1, 1))+.004*np.sin(y*70+seed*9)      # 上窄下宽
        w = np.column_stack([x, y, z]); a = np.linalg.norm(w/R, axis=1); b = np.linalg.norm(w/(R*R), axis=1); d = a*(a-1)/np.maximum(b, 1e-6)
        r = np.hypot(x*1.12, np.maximum(y+R[1]*.62, 0)*.60)+.0016*np.sin(x*130+seed*5); f = np.clip(z/R[2]*1.5, 0, 1)
        g = (.5+.5*np.cos(r*2*np.pi/wave))**2.4; slit = np.exp(-(x/(R[0]*.20))**2)*ss(R[1]*.28, -R[1]*.35, y)
        return (d+(amp*g+.015*slit)*f+R[2]*.30*ss(-R[1]*.35, -R[1]*1.0, y)*f)*.9
    return Prim(c-m, c+m, fn, k)
def rev(prof, disp=None, k=.006, cl=.9):
    """旋转轮廓实体：prof=[(y,r)...]，disp(θ,y) 为表面起伏。"""
    q = np.asarray(prof, float); r = q[:, 1].max()+.02
    def fn(p):
        th = np.arctan2(p[:, 2], p[:, 0]); y = p[:, 1]; return np.maximum(np.hypot(p[:, 0], p[:, 2])-np.interp(y, q[:, 0], q[:, 1])-(disp(th, y) if disp else 0), np.maximum(q[0, 0]-y, y-q[-1, 0]))*cl
    return Prim((-r, q[0, 0]-.002, -r), (r, q[-1, 0]+.002, r), fn, k)
def rock_prims():
    crag = lambda th, y: .006*np.abs(np.sin(th*7+np.sin(y*60)*1.2))**.7+.0035*np.abs(np.sin(th*17+y*50))-.004
    P = [rev([(0, .118), (.03, .112), (.075, .088), (.115, .078), (.150, .084), (.180, .080), (.194, .074)], crag)]; rng = np.random.default_rng(5)
    for q, (n, r, h0) in enumerate(((13, .108, .085), (12, .096, .112), (9, .082, .130))):                    # 江崖：层层耸立的棱状石片
        for i in range(n):
            a = (i+.37*q)/n*2*np.pi+rng.uniform(-.12, .12); d = np.array([np.cos(a), 0, np.sin(a)]); h = h0*rng.uniform(.82, 1.15); t = np.cross(d, [0, 1, 0])*rng.choice([-1, 1]); b = d*r-[0, .003, 0]
            def rel(s, S, x, y, rr, e, sd=i): v = y/(rr*1.1+1e-5); return -.0040*np.clip(np.abs(v)-.12, 0, 1)-.0022*np.exp(-(np.sin(v*4.2+sd)/.30)**2)*ss(0, rr*.4, x)
            P.append(tube([b, b+[0, h*.40, 0]+d*.007, b+[0, h*.78, 0]+d*.001+t*.004, b+[0, h, 0]-d*.004+t*.012], [.0215, .0200, .0135, .0025], .0025, up=[d]*2, flat=(.62, 1.12), relief=rel))
    for i in range(8):
        a = i/8*2*np.pi+.2; d = np.array([np.cos(a), .25, np.sin(a)]); P.append(ridge_lump(np.array([d[0]*.074, .150+.010*(i % 2), d[2]*.074]), d, (.036, .034, .026), .005, .0110, .0036, rng.uniform(-.5, .5), i))
    P.append(rev([(.178, .080), (.183, .088), (.192, .090), (.201, .086), (.204, .078)], lambda th, y: .0035*np.abs(np.cos(th*8)), .005))
    P.append(Prim((-.2, -.05, -.2), (.2, .0, .2), lambda p: p[:, 1], .0008, 's')); return P

# ═════ 5. 鳌座 + 鳌云柱 ═════
def ao_prims():
    P = []; rng = np.random.default_rng(11)
    def shell(p):
        q = p/np.array([.158, .112, .176])-np.array([0, .62, 0]); a = np.linalg.norm(q, axis=1); d = (a-1)*.105
        th = np.arctan2(p[:, 0], p[:, 2]); el = np.arcsin(np.clip(q[:, 1]/np.maximum(a, 1e-6), -1, 1)); X = th*4.2; Y = (el)*4.6; # 六角龟背纹
        k = np.array([1, np.sqrt(3)]); A = np.column_stack([X, Y*1.0]); g1 = (A % k)-k/2; g2 = ((A-k/2) % k)-k/2; g = np.where(((g1**2).sum(1) < (g2**2).sum(1))[:, None], g1, g2); ag = np.abs(g); hx = np.maximum(ag[:, 0], ag@np.array([.5, .8660254])); e = .5-hx
        return d-.0050*ss(0, .10, e)+.0016*(np.cos(e*42)*.5+.5)*(e > .11)
    P.append(Prim((-.17, .0, -.19), (.17, .20, .19), shell, .008))
    P.append(Prim((-.19, .02, -.21), (.19, .075, .21), lambda p: np.maximum((np.sqrt((p[:, 0]/.176)**2+(p[:, 2]/.194)**2)-1)*.17-.005*np.cos(np.arctan2(p[:, 0], p[:, 2])*22), np.abs(p[:, 1]-.050)-.012)*.8, .008))
    # 鳌首（朝南，+Z）：龙首龟身
    P.append(tube([(0, .055, .13), (0, .075, .185), (0, .108, .222), (0, .125, .246)], [.050, .044, .040, .036], .015)); P.append(ellipsoid((0, .128, .262), (.036, .031, .040), .012)); P.append(tube([(0, .128, .275), (0, .120, .306), (0, .124, .328)], [.026, .021, .018], .008, flat=(.8, 1.15)))
    for z in (1, -1):
        P.append(ellipsoid((z*.012, .137, .334), (.009, .007, .008), .004)); P.append(ellipsoid((z*.022, .147, .276), (.0095,)*3, .002)); P.append(tube([(z*.012, .156, .290), (z*.024, .162, .274), (z*.030, .166, .250), (z*.030, .180, .226)], [.005, .0075, .006, .001], .004))
        P.append(tube([(z*.016, .160, .262), (z*.022, .180, .238), (z*.026, .186, .206), (z*.022, .200, .182)], [.0085, .0075, .0062, .0016], .004)); P.append(tube([(z*.022, .110, .322), (z*.030, .106, .290), (z*.034, .108, .262)], [.004, .0055, .003], .003))
        for j in range(3): P.append(tube([(z*.030, .125-.012*j, .250), (z*.052, .122-.016*j, .232), (z*.066, .128-.020*j, .206), (z*.078, .118-.022*j, .186)], [.0085, .0085, .006, .001], .004, flat=(.7, 1.2)))
        for s, zz in ((1, .10), (-1, -.11)):                                         # 四足
            b = np.array([z*.125, .050, zz]); P.append(tube([b, b+[z*.045, -.004, s*.022], b+[z*.062, -.030, s*.046]], [.036, .030, .022], .012))
            for a in (-.6, 0, .6): d = np.array([z*np.cos(a)*.7, 0, s*.7+z*0+.5*np.sin(a)]); e = b+[z*.064, -.034, s*.050]; P.append(tube([e, e+unit(d)*.018+[0, .004, 0], e+unit(d)*.036+[0, -.012, 0]], [.0105, .0085, .0012], .004))
    P.append(tube([(0, .060, -.17), (.02, .070, -.21), (-.01, .085, -.235), (.012, .112, -.232)], [.020, .015, .010, .002], .008))
    # 海水江崖：外圈浪头
    for i in range(18):
        a = (i+.5)/18*2*np.pi; d = np.array([np.sin(a), 0, np.cos(a)]); t = np.array([np.cos(a), 0, -np.sin(a)]); s = 1 if i % 2 else -1; b = d*np.array([.196, 0, .214]); h = .036+.010*(i % 3)
        if abs(a) < .22 or abs(a-2*np.pi) < .22: h *= .5
        P.append(tube([b-t*s*.030+[0, .004, 0], b+[0, h*.6, 0]-t*s*.004, b+[0, h, 0]+t*s*.014, b+[0, h*.78, 0]+t*s*.026, b+[0, h*.62, 0]+t*s*.016], [.020, .017, .012, .008, .003], .006))
    P.append(Prim((-.225, -.002, -.24), (.225, .024, .24), lambda p: np.maximum((np.sqrt((p[:, 0]/.212)**2+(p[:, 2]/.228)**2)-1)*.2-.003*np.sin(np.arctan2(p[:, 0], p[:, 2])*40+p[:, 1]*160), p[:, 1]-.018)*.8, .006))
    # 仰覆莲束腰
    def lotus(p):
        r = np.hypot(p[:, 0], p[:, 2]); a = np.arctan2(p[:, 2], p[:, 0]); y = p[:, 1]; R = np.interp(y, [.150, .172, .200, .212, .222, .250, .266, .280], [.118, .142, .132, .112, .112, .136, .148, .118]); f = np.abs((a/(2*np.pi)*16) % 1-.5)*2
        q = np.where(y < .212, (y-.150)/.062, 1-(y-.222)/.058); w = np.sqrt(np.clip(1-np.clip(1-q, 0, 1)**3, 0, 1)); return np.maximum((r-R-.0085*np.clip((w-f)*3, 0, 1)**.6+.004*np.clip((w*.7-f)*4, 0, 1))*.75, np.abs(y-.215)-.065)
    P.append(Prim((-.17, .148, -.17), (.17, .284, .17), lotus, .006)); P.append(Prim((-.3, -.05, -.3), (.4, 0, .4), lambda p: p[:, 1], .0008, 's')); return P

CB, CT = .268, .895                                             # 云柱起止（相对 TOP）
def column_prims():
    P = []; R0 = lambda y: np.interp(y, [CB, CB+.05, .45, .62, .74, .83, CT], [.096, .088, .084, .088, .100, .122, .150])
    P.append(Prim((-.16, CB-.01, -.16), (.16, CT, .16), lambda p: np.maximum((np.hypot(p[:, 0], p[:, 2])-R0(p[:, 1])+.006+.0025*np.sin(p[:, 1]*210)*np.sin(np.arctan2(p[:, 2], p[:, 0])*14))*.85, np.abs(p[:, 1]-(CB+CT)/2)-(CT-CB)/2-.004), .004))
    pt = lambda a, y, o: np.array([np.cos(a)*(R0(y)+o), y, np.sin(a)*(R0(y)+o)]); n = 5; tiers = 6; dy = (CT-CB-.055)/tiers
    for j in range(tiers):
        yc = CB+.030+dy*(j+.5)
        for i in range(n):
            a0 = (i+.5*(j % 2))/n*2*np.pi; s = 1 if (i+j) % 2 else -1; r = min(dy*.50, .049)*(1.0 if j < 5 else 1.08); q = np.linspace(0, 1, 26); an = -np.pi/2+s*q*1.7*2*np.pi; rr = r*(1-.84*q); Rm = R0(yc)+.016
            C = [pt(a0+rr[k]*np.cos(an[k])/Rm*1.12, np.clip(yc+rr[k]*np.sin(an[k]), CB+.012, CT-.014), .013+.013*q[k]) for k in range(26)]; w = np.interp(q, [0, .1, .6, 1], [.0085, .0118, .0108, .0125])
            def rel(sw, S, x, y, e, z): return -.0024*np.exp(-(y/(e*.30+1e-5))**2)*(x > 0)
            up = [unit(np.array([c[0], 0, c[2]])) for c in C]; P.append(tube(C, w, .003, up=up, flat=(1.05, 1.0), relief=rel))
            a1 = a0+s*np.pi/n                                         # 云尾：S 形连接上层
            T = [pt(a0+s*r/Rm*.6, yc-r*.72, .012), pt(a0+s*r/Rm*1.35, yc-r*.05, .019), pt(a1+s*.03, yc+r*.75, .013), pt(a1-s*.06, min(yc+r*1.35, CT-.012), .015)]
            P.append(tube(T, [.0045, .0092, .0082, .0022], .003, up=[unit(np.array([c[0], 0, c[2]])) for c in T], relief=rel))
    # 柱头：云托盘
    P.append(Prim((-.19, CT-.018, -.19), (.19, CT+.030, .19), lambda p: np.maximum(np.hypot(p[:, 0], p[:, 2])-np.interp(p[:, 1], [CT-.015, CT, CT+.012, CT+.028], [.138, .160, .172, .166])-.004*np.cos(np.arctan2(p[:, 2], p[:, 0])*20), np.abs(p[:, 1]-CT-.007)-.0205)*.85, .005))
    return P
def saddle_prims():
    """云托：卷云夹持子午双环下缘。环缘形状直接以距离场减去。"""
    Me = D['liuhe']['meridian']; cy = D['center'][1]-TOP; y0 = cy-Me['ro']; w = Me['gap']/2+Me['t']; P = []
    P.append(Prim((-.15, CT+.02, -.17), (.15, y0+.05, .17), lambda p: np.maximum.reduce([np.hypot(p[:, 0]*1.12, p[:, 2])-np.interp(p[:, 1], [CT+.026, CT+.05, y0+.03], [.150, .134, .122]), CT+.026-p[:, 1], p[:, 1]-(y0+.030)])*.85, .006))
    for s in (1, -1):
        for t in (1, -1):
            c = np.array([s*(w+.022), y0+.030, t*.070]); q = np.linspace(0, 1, 18); an = np.pi*.9*t*0-np.pi/2+t*q*1.45*2*np.pi; rr = .034*(1-.8*q); C = [c+[s*.006*k, r*np.sin(a), r*np.cos(a)] for a, r, k in zip(an, rr, q)]; P.append(tube(C, np.interp(q, [0, .2, 1], [.009, .0125, .0115]), .004, up=[(s, 0, 0)]*2))
        P.append(ellipsoid((s*(w+.020), y0+.050, 0), (.018, .034, .036), .008)); P.append(ridge_lump((s*(w+.024), y0+.046, 0), (s, .1, 0), (.032, .034, .016), .004, .013, .003))
    def rings(p):
        r = np.hypot(p[:, 1]-cy, p[:, 2]); dr = np.abs(r-(Me['ro']+Me['ri'])/2)-(Me['ro']-Me['ri'])/2-.0006; dx = np.abs(np.abs(p[:, 0])-(Me['gap']/2+Me['t']/2))-Me['t']/2-.0006; q = np.column_stack([dr, dx]); return np.minimum(q.max(1), 0)+np.linalg.norm(np.maximum(q, 0), axis=1)
    P.append(Prim((-.06, y0-.01, -.25), (.06, y0+.2, .25), rings, .0008, 's')); return P

# ═════ 6. 云山（乾、坤、艮、巽） ═════
MH = D['mountain']['height']; MB = .150
def mountain_prims(seed=1):
    rng = np.random.default_rng(seed); P = []; sx = .150
    prof = np.array([[0, .270], [.030, .270], [.034, .258], [.046, .258], [.104, .222], [.110, .230], [.134, .230], [MB, .226]])
    def ped(p):
        x, z, y = p[:, 0], p[:, 2], p[:, 1]; s = np.interp(y, prof[:, 0], prof[:, 1]); m = np.maximum(np.abs(x), np.abs(z)); d = (m-s)*.82; t = np.where(np.abs(x) > np.abs(z), z, x); q = 1-np.clip((y-.047)/.057, 0, 1); u = t/(2*s)*9; f = np.abs((u+.5) % 1.0-.5)*2; w = np.sqrt(np.clip(1-np.clip((q-.4)/.6, 0, 1)**2, 0, 1))
        d = d-.009*(np.clip((w-f)*3.2, 0, 1)**.6-.4*np.clip((w*.7-f)*4, 0, 1))*ss(.046, .051, y)*ss(.105, .100, y); return smax(smax(d, y-MB+.012, .001), -y, .001)
    P.append(Prim((-.28, -.002, -.28), (.28, MB, .28), ped, .001)); R = lambda y: np.interp(y, [MB, .30, .55, .85, 1.1, MH-.10], [.158, .148, .124, .110, .098, .058]); C = lambda y: np.array([.016*np.sin(y*3.1+seed), 0, .014*np.sin(y*2.3+seed*2)])
    P.append(tube([C(y)+[0, y, 0] for y in np.linspace(MB-.02, MH-.07, 9)], [R(y) for y in np.linspace(MB-.02, MH-.07, 9)], .01, step=.006, relief=lambda s, S, x, y, r, e: .004*np.sin(S*70+np.arctan2(y, x)*6)))
    n = 96
    for i in range(n):
        q = (i+.5)/n; y = MB+.018+(MH-MB-.075)*q**1.06; a = i*2.399963+rng.uniform(-.25, .25); d = np.array([np.cos(a), rng.uniform(.05, .35)+.5*(q > .93), np.sin(a)]); k = np.interp(q, [0, .5, 1], [1.12, 1.0, .82])*rng.uniform(.82, 1.18)
        c = C(y)+np.array([d[0]*R(y), y, d[2]*R(y)])*[1, 1, 1]; P.append(ridge_lump(c, d, (.056*k*rng.uniform(.85, 1.15), .080*k*rng.uniform(.85, 1.2), .050*k), .006, .0165*k, .0052, rng.uniform(-.55, .55), rng.uniform(0, 6)))
    return P

# ═════ 7. 梁侧兽首（水孔） ═════
def spout_prims():
    P = [Prim((-.045, -.045, -.004), (.045, .045, .012), lambda p: np.maximum(np.hypot(p[:, 0], p[:, 1])-.036-.0022*np.cos(np.arctan2(p[:, 1], p[:, 0])*12), np.abs(p[:, 2]-.003)-.006), .004), ellipsoid((0, .004, .018), (.026, .024, .022), .008), tube([(0, .000, .026), (0, -.004, .044), (0, -.001, .055)], [.017, .014, .0125], .006, flat=(.85, 1.2))]
    P.append(tube([(0, -.012, .022), (0, -.019, .042), (0, -.017, .050)], [.011, .009, .006], .003, flat=(.6, 1.2)))
    for z in (1, -1):
        P += [ellipsoid((z*.0115, .012, .034), (.0062,)*3, .0012), ellipsoid((z*.0065, .005, .057), (.0055, .0048, .005), .002), tube([(z*.004, .018, .036), (z*.013, .0215, .032), (z*.022, .020, .022), (z*.030, .027, .014)], [.003, .0048, .0042, .0008], .002), tube([(z*.012, .022, .022), (z*.018, .034, .014), (z*.014, .043, .010)], [.0052, .0042, .001], .003)]
        for j in range(4): a = 2.7-.55*j; P.append(tube([(z*.020, -.002-.004*j, .014), (z*(.030+.002*j), .004-.010*j, .010), (z*(.040-.002*j), .002-.013*j, .008)], [.0055, .0052, .0008], .002))
    P.append(ellipsoid((0, -.0105, .056), (.0050, .0036, .010), .002, op='s')); return P

if __name__ == '__main__':
    which = sys.argv[1]; h = float(sys.argv[2]); tgt = int(sys.argv[3]); t = time.time()
    if which.startswith('panel'):
        V, N, F = {'panel_outer': panel_outer, 'panel_scroll': panel_scroll}[which]().mesh(0)
    else: V, N, F = polygonize({'foot': foot_prims, 'rock': rock_prims, 'ao': ao_prims, 'column': column_prims, 'saddle': saddle_prims, 'mountain': mountain_prims, 'spout': spout_prims}[which](), h, procs=2); V, N, F, c = largest(V, N, F); print(which, '连通块', c)
    v, n, f, i = decimate(V, N, F, tgt); print(which, len(F), len(f), '%.1fs' % (time.time()-t)); np.savez(CACHE+f'/{which}_prev.npz', v=v, n=n, f=f, frame='raw')
