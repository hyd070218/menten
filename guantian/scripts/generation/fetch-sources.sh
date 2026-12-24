#!/usr/bin/env bash
# 下载构建所需的开源素材源文件（字体、星表、星官、银河底图）。许可见 docs/ASSET_LICENSES.md
set -euo pipefail
cd "$(dirname "$0")/../.."; mkdir -p .cache/fonts .cache/sky; G=https://raw.githubusercontent.com/google/fonts/main/ofl
get(){ [ -s "$2" ] || curl -fsSL -o "$2" "$1"; }
get $G/lxgwwenkaitc/LXGWWenKaiTC-Regular.ttf .cache/fonts/LXGWWenKaiTC-Regular.ttf & get "$G/notoserifsc/NotoSerifSC%5Bwght%5D.ttf" .cache/fonts/NotoSerifSC.ttf & get "$G/notosanssc/NotoSansSC%5Bwght%5D.ttf" .cache/fonts/NotoSansSC.ttf &
get $G/ibmplexmono/IBMPlexMono-Regular.ttf .cache/fonts/IBMPlexMono-Regular.ttf & get "$G/cormorantgaramond/CormorantGaramond%5Bwght%5D.ttf" .cache/fonts/CormorantGaramond.ttf & wait
D=https://raw.githubusercontent.com/ofrohn/d3-celestial/master/data
get https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv .cache/sky/hyg.csv & get $D/constellations.lines.cn.json .cache/sky/lines.cn.json & get $D/constellations.cn.json .cache/sky/cons.cn.json & get $D/starnames.cn.json .cache/sky/names.cn.json & get https://svs.gsfc.nasa.gov/vis/a000000/a004800/a004851/milkyway_2020_4k.exr .cache/sky/mw.exr & wait
