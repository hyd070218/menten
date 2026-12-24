"""星空数据：HYG v4.1 恒星表 → 紧凑二进制；d3-celestial 中国星官连线与星名；NASA 深空星图银河底图。"""
import csv, json, struct, numpy as np, os, sys
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); S = R+'/.cache/sky/'; O = R+'/public/data/'; os.makedirs(O, exist_ok=True)
names = json.load(open(S+'names.cn.json')); st = []; named = {}
for r in csv.DictReader(open(S+'hyg.csv', encoding='utf8')):
    if r['proper'] == 'Sol' or not r['mag']: continue
    m = float(r['mag'])
    if m > 8.0: continue
    a, d = np.radians(float(r['ra'])*15), np.radians(float(r['dec'])); ci = float(r['ci'] or .6); st.append((m, a, d, ci, int(r['hip'] or 0), r['proper']))
st.sort(); b = bytearray()
for i, (m, a, d, ci, hip, pr) in enumerate(st):
    b += struct.pack('<hhhBB', *(int(round(q*32767)) for q in (np.cos(d)*np.cos(a), np.cos(d)*np.sin(a), np.sin(d))), int(np.clip((m+2)*25, 0, 255)), int(np.clip((ci+.5)*80, 0, 255)))
    n = names.get(str(hip))
    if hip and (n and n['name'] and m < 5.2 or m < 2.2): named[hip] = [i, (n or {}).get('name') or pr, pr, round(np.degrees(a), 4), round(np.degrees(d), 4), round(m, 2)]
open(O+'stars.bin', 'wb').write(b)
# 二十八宿距星（HIP）：据《中国恒星观测史》通行认定；胃昴觜等古今有别者取通行者
DET = {'角':65474,'亢':69427,'氐':72622,'房':78265,'心':80112,'尾':82514,'箕':88635,'斗':92041,'牛':100345,'女':102618,'虚':106278,'危':109074,'室':113963,'壁':1067,'奎':3693,'娄':8903,'胃':12719,'昴':17499,'毕':20889,'觜':26207,'参':25930,'井':30343,'鬼':41822,'柳':42313,'星':46390,'张':48356,'翼':53740,'轸':59803}
bh = {h: (np.degrees(a), np.degrees(d), m) for m, a, d, c, h, p in st if h}
xiu = [[k, h, round(bh[h][0], 4), round(bh[h][1], 4), names.get(str(h), {}).get('name', k+'宿一')] for k, h in DET.items()]
ln = json.load(open(S+'lines.cn.json')); co = {f['id']: f['properties'] for f in json.load(open(S+'cons.cn.json'))['features']}; A = []
for f in ln['features']:
    p = co.get(f['id']); 
    if p: A.append([p['name'], p['en'], [round(p['display'][0], 2), round(p['display'][1], 2)], [[round(x, 2) for q in s for x in q] for s in f['geometry']['coordinates']]])
json.dump({'stars': list(named.values()), 'xiu': xiu, 'asterisms': A}, open(O+'sky.json', 'w'), ensure_ascii=False, separators=(',', ':'))
print('恒星', len(st), '有名', len(named), '星官', len(A)); print([(x[0], x[2]) for x in xiu])
if '--mw' in sys.argv:
    import bpy; from PIL import Image
    im = bpy.data.images.load(S+'mw.exr'); W, H = im.size; a = np.empty(W*H*im.channels, 'f'); im.pixels.foreach_get(a); a = a.reshape(H, W, -1)[::-1, :, :3]
    a = a.reshape(H//2, 2, W//2, 2, 3).mean((1, 3)); print('范围', a.max((0, 1)), np.percentile(a, 99)); k = np.percentile(a.mean(2), 99.7); L = a.mean(2, keepdims=True); a = L+(a-L)*1.25; a = np.clip(a/k, 0, None); a = (a/(1+a*.35))**(1/2.2)*.92
    Image.fromarray((np.clip(a, 0, 1)*255).astype('u1')).save(R+'/public/textures/milkyway.webp', quality=88, method=6); print(os.path.getsize(R+'/public/textures/milkyway.webp'))
