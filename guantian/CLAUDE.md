# 观天 · 浑天仪 —— 协作须知

三维交互数字展品，原型为紫金山明代铜浑仪。所有者没有编程基础：回复用通俗中文，常规技术选择自行决定。

## 必守

- 尺寸只改 `src/data/dimensions.json`，铭文只改 `src/data/inscriptions.json`，不要在别处写死。
- 改动环体或轴承后必须跑 `python3 scripts/validation/interference.py`，要求零干涉。
- 刻度、文字是真实几何，不用贴图代替。龙柱不得简化为圆柱。
- 推测性结构必须在 `src/data/parts.ts` 标 `conf: 'C'` 并写明“推测”（有测试把关）。
- 铜色以深褐为底，绿锈集中在凹处与积水面；避免整体金黄。
- 界面配色、字体见 `src/ui/style.css` 顶部变量；不用 Emoji、不加网页卡片。
- 同仓库根目录是另一个项目“声序”，不要改动它。

## 常用命令

| 目的 | 命令 |
| --- | --- |
| 重建模型 | `bash scripts/modeling/build_all.sh`（全量约 4 分钟，有缓存；依赖 `scripts/modeling/requirements.txt`） |
| 构建 | `npm run build` |
| 单元 / 端到端测试 | `npm test` / `npm run test:e2e`（各约 1 秒 / 40 秒，后者需先构建） |
| 截图核对 | 先 `npx vite preview --port 4173`，再 `node scripts/validation/shot.mjs out.png q=high n=6 "js"`；带界面用 `ui.mjs` |
| 片头净空 | `node scripts/validation/intro-clearance.mjs` |
| 裁剪字体 | `python3 scripts/generation/fonts.py`（**新增汉字后必须重跑**，否则缺字） |
| 离线包 | `npm run pack:offline`，再把单文件版复制到 `offline/` |
| 受限托管版 | `npm run pack:text`：把 .glb/.bin 改存为 Base64 的 .json，用于不提供二进制文件的平台 |

## 易错点

- 云端只有软件渲染，`high` 画质每次采样数秒。核对构图用 `q=low` 或 `medium`、`n=3`。
- `?hold=1` 停止主循环供脚本逐帧驱动；`?enter=1` 跳过启动页；`?q=low` 指定画质。
- 着色器改动后要同时看三种环境，以及剖面和微观模式。
- 低画质近看也要有刻度：`low` 档用中档模型加更严的 LOD 阈值，不要改回 `lo`。
- 剖切封口依赖模板缓冲（`models/caps.ts`）；倒影通道没有模板缓冲，期间须隐藏封口。

文档：`docs/ARCHITECTURE.md`（结构与坐标系）、`docs/RESEARCH.md`（依据）、`PROGRESS.md`（现状）。
