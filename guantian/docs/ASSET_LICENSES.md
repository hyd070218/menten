# 素材与许可

本目录（`guantian/`）的模型、贴图、声音、图标均由本项目脚本生成，没有使用第三方模型、照片或录音。用到的第三方内容如下。

| 内容 | 来源 | 许可 | 在项目中的形态 |
| --- | --- | --- | --- |
| 恒星表 | HYG Database v4.1（astronexus） | CC BY-SA 4.0 | `public/data/stars.bin`、`sky.json` 中的恒星部分。该衍生数据同样按 CC BY-SA 4.0 提供 |
| 中国星官连线、星名 | d3-celestial（Olaf Frohn） | BSD 3-Clause | `public/data/sky.json` |
| 银河底图 | NASA/Goddard SVS《Deep Star Maps 2020》，恒星数据来自 Gaia DR2（ESA/Gaia/DPAC）等 | NASA 素材，一般不受版权限制，请注明来源 | `public/textures/milkyway.webp` |
| 思源宋体、思源黑体 | Google Fonts（Adobe、Google） | SIL OFL 1.1 | `public/fonts/gt-serif.woff2`、`gt-sans.woff2`（已裁字改名） |
| IBM Plex Mono、Cormorant Garamond | Google Fonts | SIL OFL 1.1 | `gt-mono.woff2`、`gt-latin.woff2`（已裁字改名） |
| 霞鹜文楷 TC | Google Fonts（LXGW） | SIL OFL 1.1 | 铭文轮廓，已转为模型几何 |
| three.js、three-mesh-bvh、meshoptimizer | npm | MIT | 随构建打包 |
| astronomy-engine（Don Cross） | npm | MIT | 随构建打包 |

d3-celestial 版权声明：Copyright (c) 2015, Olaf Frohn. All rights reserved. 完整条款见 https://github.com/ofrohn/d3-celestial/blob/master/LICENSE 。

本目录之外是同仓库的另一个项目，适用它自己的许可。
