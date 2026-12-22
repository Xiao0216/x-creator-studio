# Hush-Ai 与小亿  /  V3 搪胶手办

[白模](renders/v3_clay_hero.png) · [彩色](renders/v3_color_hero.png) · [淡彩](renders/v3_pastel_hero.png) · [三版对照](renders/v1_v2_v3_evolution.png) · [六格细节](renders/v3_detail_sheet.png)

Blender 4.5.3 LTS，Cycles，Apple M2 Metal。三版按顺序生成、看图、修改。最终主图与细节图使用 40 次采样上限和降噪。模型为静态展示件，脸、眼皮、发束、衣褶、鞋带和猫须均为三维几何。没有用参考图贴片替代模型。两份工程含摄影棚，导出的模型不含摄影棚、灯光或相机。

## 版本记录

| 版本 | 三角面 | 角色物件 | 主发束 | 表面细发纹 | 现场记录 |
|---|---:|---:|---:|---:|---|
| V1 | 205,932 | 306 | 75 | 75 | [初检](v1/critique.md) · [全身](v1/color_hero.png) · [脸](v1/face.png) · [统计](v1/stats.json) |
| V2 | 370,252 | 642 | 83 | 332 | [复检](v2/critique.md) · [全身](v2/color_hero.png) · [脸](v2/face.png) · [统计](v2/stats.json) |
| V3 | 534,224 | 1,103 | 99 | 594 | [全身](v3/color_hero.png) · [脸](v3/face.png) · [统计](v3/stats.json) · [读回核验](v3/verification.json) |

统计来自各角色集合的网格三角化结果。每根主发束单独沿三次样条扫掠，截面由宽到窄并带起伏。表面细发纹只计独立生成的曲线扫掠网格，未将截面沟槽、眉纹或猫须计入。源文件保留分件网格，控制点在生成脚本里。V1、V2 的对照图为当时的试渲，采样、尺寸和布光有差异。

## 第一版为什么不像？逐版改了什么？

| 部位 | V1 看见的问题 | V2 改动和复查 | V3 收尾 |
|---|---|---|---|
| 眉眼与表情 | 眼睛偏圆，眼角细，正面光冲淡鼻尖 | 压低眼高，增加眼皮厚度和眼尾，眼褶仍显生硬 | 收细眼褶，增加眉毛起伏、虹膜放射纹与清漆高光，鼻尖、两颊加暖色，轻提一边嘴角 |
| 发型 | 脑后像成排鳞片，发尾外张，白模纹理偏弱 | 加刘海层次，错开后脑发尾，部分发梢仍短钝 | 加外翻鬓发与发旋，收窄耳后发尾，露出两边耳机柄。后脑发束的排列仍比参考图规律 |
| 上衣与插兜 | 袖口断层，领口露肤，手腕下方截断 | 重建袖筒和半片裤型，手臂伸入袋口，肩部局部鼓起 | 收肩、压低领口并加罗纹，减弱规则的压纹，下摆保留受力褶 |
| 裤袋、配件与鞋 | 侧袋像方块，鞋面层次少 | 加侧褶、翻盖、织带和鞋眼，鞋带结被裤脚挡住 | 移出鞋带结，补后袋线、表盘刻度、表冠和鞋侧包边 |
| 小亿 | 侧面与裤腿重合，前腿接缝硬 | 三视图单独排开，补脸侧短毛，耳内仍平 | 重做凹耳和耳内细毛，收前腿根部，减小眼高。实测高度为人物的 28.47% |

## 与参考图的差异

按彩色正面参考连发梢量到下巴，头约占身高的 32%。本作优先匹配这一轮廓，约 3.1 头身，未强行拉到文字标注的 2.7 头身。人物站姿比白模参考更直，衣袖和猫前腿可看出分件边界，背部部分发束仍较整齐。白模在眼口保留了较深的同色明暗，方便判断眼神。没有做骨骼绑定、实体打印的封闭性检查或模具拆分。

主图和源模型都把小亿放在人物左脚边。三视图为便于检查侧面和背面，沿画面横向将小亿排在人物右侧。鞋、猫和侧袋特写隐藏会遮挡主体的另一角色。发布图使用官方 Hush-Ai 署名，原始渲染留在各版目录。

## 文件与接入

| 文件 | 用途 |
|---|---|
| [彩色工程](blend/hushai_xiaoyi_v3_color.blend) · [白模工程](blend/hushai_xiaoyi_v3_clay.blend) | 角色分成七个可独立隐藏或编辑的集合，另有摄影棚 |
| [网页模型](viewer/models/hushai_xiaoyi_v3.glb) · [镜头和配色](viewer/models/hushai_xiaoyi_v3.presets.json) | GLB 2.0，10,973,888 字节，49 个网格、40 个命名材质，270,450 个导出顶点 |
| [彩色三视图](renders/v3_turnaround_color.png) · [白模三视图](renders/v3_turnaround_clay.png) | 2044 × 1204，正面、左侧、背面 |
| [白模](renders/v3_clay_hero.png) · [淡彩](renders/v3_pastel_hero.png) · [彩色](renders/v3_color_hero.png) | 各 1080 × 1440 |
| [细节](renders/v3_detail_sheet.png) · [演进](renders/v1_v2_v3_evolution.png) | 2104 × 2633，2016 × 2010 |
| [V1 三视图](v1/turnaround_color.png) · [V1 白模](v1/clay_hero.png) · [V2 三视图](v2/turnaround_color.png) · [V2 白模](v2/clay_hero.png) | 各版保留单机位原图、建模脚本与评审记录 |
| [生成器](scripts/build_model.py) · [渲染及导出](scripts/render_and_export.py) · [拼图](scripts/plates.py) | V1、V2 调用对应目录的历史建模代码，V3 使用当前生成器 |
| [源文件与二进制检查](scripts/verify.py) · [导入检查](scripts/reimport.py) · [读回数据](v3/reimport.json) | 重开两个工程并对照面数，检查索引、坐标和法线，再以 Blender 原生导入器读取 GLB |

GLB 按角色集合与材质合并小零件。节点名称和自定义字段 `part` 保留 `HushAi_Hair`、`HushAi_Head`、`HushAi_Eyes`、`HushAi_Accessories`、`HushAi_Clothes`、`HushAi_Sneakers`、`XiaoYi_Cat`。前两份工程与 GLB 重导入结果均为 534,224 个三角面。

GLB 为彩色基准，淡彩及白模由查看器按旁边的预设文件切换。该文件按材质名称给出线性 RGB，镜头按「目标点、正交可见高度」排列，Y 轴向上，人物面向 +Z。白模需关闭顶点色、清漆与金属度，恢复彩色时重新开启两张脸的顶点色。淡彩时把脸部顶点色从白向原色混合 59%。查看器的实时灯光与 Cycles 的遮蔽效果会有差异，网页交互与设备性能留待第二阶段验证。

## 本机复现

从本目录依次执行。渲染入口会检查现有 Blender 进程。只生成几何时可把 Blender 的脚本入口改为 `scripts/build_model.py`，传同一版本参数。拼图依赖本机 Python 的 Pillow 和 macOS 字体。

```sh
export PATH="/opt/homebrew/bin:$PATH"
B="/Users/ze/Desktop/抖音自媒体/tools/blender45/Blender.app/Contents/MacOS/Blender"
scripts/run.sh --version v1 --scale .55 --samples 6
scripts/run.sh --version v2 --scale .67 --samples 9
scripts/run.sh --version v3
"$B" -b --factory-startup --python-exit-code 1 --python scripts/verify.py
"$B" -b --factory-startup --python-exit-code 1 --python scripts/reimport.py
python3 scripts/handoff.py
python3 scripts/plates.py
```
