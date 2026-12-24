# 架构

## 数据流

```
dimensions.json / inscriptions.json        ← 尺寸与铭文的唯一来源
        │
        ├─ scripts/modeling (Python)  →  实体网格 → LOD → 逐顶点遮罩 → GLB ×3
        └─ src (TypeScript)           →  运动学、读数、镜头
```

## 建模（scripts/modeling）

| 文件 | 作用 |
| --- | --- |
| `engrave.py` | 环体内核。刻线、文字都是凹刻几何；输出水密网格 |
| `rings.py` | 三仪全部机械零件与榫接、轴承（manifold3d 布尔运算） |
| `sdf.py` | 距离场雕塑内核：稀疏分块、Marching Cubes、高模→低模法线回传 |
| `dragon.py` `dragon_head.py` `base.py` | 龙柱；水趺、鳌云柱、云山、浮雕 |
| `bake.py` | 逐顶点遮罩：R 环境遮蔽，G 凹槽，B 棱边磨损 |
| `export.py` + `generation/pack-models.mjs` | 装配、三档 GLB（Meshopt 压缩） |
| `preview.py` | Blender Cycles 离线预览（可选，需 `pip install bpy`） |

LOD：`lo` 首屏（2.3 MB）、`mid`（8.4 MB）、`hi`（20.7 MB），依次载入。运动时按每米所占像素逐零件选用，静止累积时换回最高档；阴影与地面倒影始终用 `lo`。环体的低档由参数控制刻度细分生成，而不是事后减面。

## 坐标系与运动关系

世界：X 东、Y 上、Z 南，单位米。极轴坐标系：Y' 北天极，X' 东，Z' 赤道上中天点。

```
root
├─ 支承、水趺、云山（固定）
└─ lift（分解第一层上升）
   ├─ world：地平圈（固定）
   └─ polar：
      ├─ 六合仪（固定）
      ├─ 三辰仪位移 ─ jSan  绕 Y' 转动（−角度）
      └─ 四游仪位移 ─ jSi   绕 Y' 转动（−时角）
                       └─ jTube  绕 X' 转动（去极角 0–180°）
```

分解位移加在关节坐标**之内**，因此复原后与分解前的机械姿态严格相同。

读数：时角 H = 四游仪角；去极度 = 窥管角；环上赤经 = 三辰仪角 − 四游仪角，查环刻得入宿度。

## 运行时（src）

- `core/pipeline.ts`：MSAA 场景 → GTAO → 体积光 → 时间累积 → 景深 → 泛光 → 描边、ACES。画面静止时抖动相机与光源并累积 10–72 帧，之后停止重绘场景。实时星空的缓慢移动用 `soften()` 渐次替换旧采样，不重新开始累积。
- `materials/bronze.ts`：青铜着色器。剖切封口见 `models/caps.ts`：逐零件用模板缓冲统计正反面，只在剖切面真正位于实体之内的地方绘制剖面线。透明用随机丢弃实现，不需要排序，累积后收敛。
- `mechanics/kinematics.ts`：不依赖 DOM 和 Three.js 的纯运动学，可单独测试。
- `scene/environment.ts`：三种环境；环境反射由发光面板房间实时烘焙，没有外部 HDR 文件。
- `interaction/`：BVH 拾取、触控、测量、观测。`animation/`：片头、分解、剖切。`audio/`：实时合成。`ui/`：原生 DOM，无框架。
