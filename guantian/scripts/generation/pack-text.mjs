// 生成“受限托管”版本：把 .glb/.bin 改存为 Base64 的 .json，供不提供二进制文件的静态托管使用。用法 node pack-text.mjs [输出目录]
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), D = R + '/dist', O = path.resolve(process.argv[2] ?? R + '/release/text'); if (!fs.existsSync(D + '/index.html')) throw new Error('请先执行 npm run build'); fs.rmSync(O, { recursive: true, force: true }); fs.cpSync(D, O, { recursive: true });
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const f of walk(O)) if (/\.(glb|bin)$/.test(f)) { fs.writeFileSync(f + '.json', JSON.stringify({ base64: fs.readFileSync(f).toString('base64') })); fs.rmSync(f); }
const h = O + '/index.html'; fs.writeFileSync(h, fs.readFileSync(h, 'utf8').replace('</title>', '</title>\n<script>window.__GT_B64=true</script>')); let t = 0; for (const f of walk(O)) { const n = fs.statSync(f).size; t += n; console.log(path.relative(O, f), (n / 1024 | 0) + ' KB'); } console.log('合计', (t / 1048576).toFixed(1), 'MB');
