"""按界面与数据中实际出现的字符裁剪字体（全部为 OFL 许可），输出 woff2。"""
import os, glob, subprocess, sys
R = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..')); F = R+'/.cache/fonts/'; O = R+'/public/fonts/'; os.makedirs(O, exist_ok=True)
ch = set(''.join(open(f, encoding='utf8').read() for p in ('src/**/*.ts', 'src/**/*.css', 'src/data/*.json', 'index.html', 'public/data/sky.json') for f in glob.glob(R+'/'+p, recursive=True)))
ch |= {chr(i) for i in range(32, 127)} | set('°′″·—–…「」『』《》〈〉“”‘’、，。；：？！（）×÷±−→←↑↓½¼⅝⅛　〇')
cj = ''.join(sorted(c for c in ch if ord(c) >= 32)); open(F+'chars.txt', 'w', encoding='utf8').write(cj)
def sub(a):
    src, out, axes, text = a; T = F+out+'.txt'; open(T, 'w', encoding='utf8').write(text); t = F+'_'+out+'.ttf'      # 先裁字，再收窄字重轴，最后转 woff2：比反过来快几十倍
    subprocess.run([sys.executable, '-m', 'fontTools.subset', F+src, '--text-file='+T, '--layout-features=kern,liga,tnum,locl,mark', '--output-file='+t], check=True)
    if axes: subprocess.run([sys.executable, '-m', 'fontTools.varLib.instancer', t, *axes, '-o', t+'2', '-q'], check=True); os.replace(t+'2', t)
    subprocess.run([sys.executable, '-m', 'fontTools.subset', t, '--unicodes=*', '--flavor=woff2', '--layout-features=*', '--output-file='+O+out+'.woff2'], check=True); return f"{out} {len(text)} 字 {os.path.getsize(O+out+'.woff2')//1024} KB"
lat = ''.join(chr(i) for i in range(32, 256) if chr(i).isprintable())+'–—’“”'
if __name__ == '__main__':
    from concurrent.futures import ThreadPoolExecutor
    J = [('NotoSerifSC.ttf', 'gt-serif', ['wght=400:700'], cj), ('NotoSansSC.ttf', 'gt-sans', ['wght=300:600'], cj), ('IBMPlexMono-Regular.ttf', 'gt-mono', None, lat+'°′″−×±'), ('CormorantGaramond.ttf', 'gt-latin', ['wght=400:600'], lat)]
    with ThreadPoolExecutor(4) as ex:
        for r in ex.map(sub, J): print(r)
