#!/bin/sh
# 观天·浑天仪 本地服务。使用系统自带的 python3。
cd "$(dirname "$0")/site" || exit 1
command -v python3 >/dev/null || { echo "没有找到 python3。请改用单文件版，双击即可打开。"; exit 1; }
P=8437; URL="http://localhost:$P/"; ( sleep 1; (command -v open >/dev/null && open "$URL") || xdg-open "$URL" ) >/dev/null 2>&1 &
echo "观天 · 浑天仪： $URL   按 Ctrl+C 退出"; exec python3 -m http.server $P --bind 127.0.0.1
