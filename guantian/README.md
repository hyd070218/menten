# 观天 · 浑天仪

*GUANTIAN — The Art of Celestial Mechanics*

一架可以拆开、转动、剖切，也能真正对准星空的明代浑天仪。原型是南京紫金山天文台藏明正统年间铜浑仪。

![皇家观象台](docs/screenshots/hall.jpg)

| | |
| --- | --- |
| ![龙首](docs/screenshots/dragon.jpg) | ![刻度与铭文](docs/screenshots/inscription.jpg) |
| ![极枢剖面](docs/screenshots/bearing.jpg) | ![星河](docs/screenshots/sky.jpg) |
| ![结构分解](docs/screenshots/explode.jpg) | ![从窥管中看天狼星](docs/screenshots/tube.jpg) |

以上都是程序实时渲染的画面，没有后期修图。

## 怎样打开

**最简单：离线单文件版。** 下载 [`offline/观天-浑天仪-单文件版.html`](offline/观天-浑天仪-单文件版.html)（约 20 MB，在文件页点右上角的下载按钮），双击即可，不需要安装任何东西，断网也能用。它使用中档精度模型；想看最高精度，请用在线版，或执行 `npm run pack:offline` 生成文件夹版。

**在线版。** 二选一，做一次即可：

- *GitHub Pages*：仓库 **Settings → Pages → Source** 选 **GitHub Actions**；再到 **Actions → 观天 · 发布到 GitHub Pages → Run workflow**。几分钟后，Pages 设置页会显示网址。
- *Vercel*：用 GitHub 账号登录 vercel.com → **Add New → Project** → 选择本仓库 → **Root Directory** 选 `guantian` → **Deploy**。

**开发者。**

```bash
cd guantian
npm ci
npm run dev        # 开发
npm run build      # 生成 dist/，可部署到任意静态空间或子路径
npm test           # 单元测试
npm run test:e2e   # 端到端交互测试（需 Playwright 与 Chromium）
```

## 怎样操作

| 鼠标、键盘 | 触控 | 作用 |
| --- | --- | --- |
| 左键拖动 | 单指 | 环绕 |
| 右键拖动 | 双指移动 | 平移 |
| 滚轮 | 双指捏合 | 缩放，可一直推近到刻痕 |
| 单击、双击 | 轻点、双击 | 选择、聚焦 |
| — | 长按 | 查看零件 |
| Shift + 拖动 | — | 精细操作 |
| 1–7 | 底部工具栏 | 观察、操作、分解、剖面、微观、观测、测量 |
| F / R / H / T | — | 聚焦所选 / 复位 / 隐藏界面 / 零件目录 |
| 空格 / Esc | — | 暂停或继续 / 退出当前模式 |

在“操作”模式里，直接拖住三辰仪、四游仪或窥管就能转动它们。

## 哪些是史实，哪些是推测

每个零件都标明了依据和可信度。总体尺寸、环圈构成、刻字内容有文献或实物可证；轴承、销键等内部零件没有公开资料，是依机械原理作的推测。详见 [docs/RESEARCH.md](docs/RESEARCH.md)。

## 文档

[史料依据](docs/RESEARCH.md) · [架构](docs/ARCHITECTURE.md) · [质量报告](docs/QUALITY_REPORT.md) · [素材许可](docs/ASSET_LICENSES.md) · [进度](PROGRESS.md) · [路线图](ROADMAP.md) · [更新记录](CHANGELOG.md)
