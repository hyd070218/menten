#!/usr/bin/env bash
# 从零重建全部模型与资源。依赖：Python 3.11+（见 requirements.txt）、Node 20+。带内容缓存，重复执行只重算改动部分。
set -euo pipefail
cd "$(dirname "$0")/../.."
[ -f .cache/fonts/LXGWWenKaiTC-Regular.ttf ] || bash scripts/generation/fetch-sources.sh
( cd scripts/modeling; GT_LOD=0 python3 build_rings.py | tail -1; GT_LOD=1 GT_PROCS=2 python3 build_rings.py | tail -1 & GT_LOD=2 GT_PROCS=2 python3 build_rings.py | tail -1 & wait; python3 build_sculpt.py; python3 export.py )
for t in lo mid hi; do node scripts/generation/pack-models.mjs $t & done; wait
