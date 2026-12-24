"""读取 src/data/dimensions.json —— 几何尺寸唯一来源。"""
import json, os
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
D = json.load(open(os.path.join(ROOT, 'src', 'data', 'dimensions.json'), encoding='utf8'))
CACHE = os.environ.get('GT_CACHE', os.path.join(ROOT, '.cache', 'modeling'))
os.makedirs(CACHE, exist_ok=True)
DU = 360.0 / D['duPerCircle']          # 一古度对应的现代角度
