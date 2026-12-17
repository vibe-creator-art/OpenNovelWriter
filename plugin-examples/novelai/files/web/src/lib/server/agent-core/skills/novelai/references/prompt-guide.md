# NovelAI 提示词手册

> 画风词表、模板和部分经验改编自 [dsh-novelai](https://www.npmjs.com/package/dsh-novelai) 的提示词手册（MIT，许可见 `LICENSE-dsh-novelai.txt`）；语法、标签和上限以 [NovelAI 官方文档](https://docs.novelai.net/en/image/) 为准，两者不一致的地方已按官方改正。

## 权重

| 写法 | 作用 |
| --- | --- |
| `1.5::full body ::` | 把两对冒号之间的内容加权到 1.5 |
| `0.6::watercolor ::` | 减弱 |
| `-2::hat ::` | 负权重：从画面里去掉（V4.5 和 V5） |
| `{tag}` / `[tag]` | ×1.05 / ÷1.05，可以叠加 |

- 一段权重一定要用 `::` 收尾，否则会一直作用到后面所有的词。`::` 前留一个空格，以免和以数字结尾的标签混在一起。
- 变化不是线性的：1.1–1.3 几乎看不出来，1.5–1.8 才明显，只有要死死按住一个作品的画风时才用到 3–4。
- 混合几种画风时反过来压低：`0.8::风格A ::, 0.3::风格B ::, 0.2::风格C ::`。每个都加到 1.5 会糊成一团。
- 不要用 Stable Diffusion 的 `(tag:1.2)`，NovelAI 不认。

## 顺序和特殊标签

顺序建议：数据集标签 → 人数 → 角色名 → 作品名 → 外貌衣着动作 → 场景 → 光线与风格。

- 数据集标签放在最前面：`background dataset` 画没有人物的风景、静物（偏照片），`fur dataset` 画兽人。
- 复杂度（只有 V5）：`high complexity` 适合一般的精美插画；`low complexity`、`ultra complexity` 会改变画风，只在要特殊风格时用。
- 年代：`year 2024` 这样的标签让画风贴近那一年；V5 还有 `meta:golden era`、`meta:novel era`。
- `location`：要有场景，但不限定室内外。`depthness`（V5）：明暗更有层次。
- 视觉小说风格（V5）：`visual novel cg`、`visual novel sprite`（立绘）、`visual novel bg`（背景）、`visual novel chibi`。
- 透明（V5）：`transparent background` 背景透明，`alpha transparency` 让火焰、伞这类东西半透明。效果不够时加权：`2.1::transparent background ::`。
- 改过名字的标签：剪刀手是 `peace sign`，立绘是 `character image`，不要写 `v`、`tachi-e`。
- 想要什么、不想要什么都可以直接写进正面提示词，例如 `no halo`、`no lineart`。

## 长度上限

| 模型 | 提示词 | 画面文字 |
| --- | --- | --- |
| V5 Full | `prompt` 约 1470 token | 750 个字符 |
| V5 Curated | `prompt` 约 700 token | 374 个字符 |
| V4.5 | `prompt` 加全部角色约 512 token，不支持日文和表情符号 | 118 个字符，只支持英文 |

负面提示词另外计算。写得长不等于更好，主要特征写清楚就够。

## 多个角色

- 人数标签（`2girls, 1boy`）写在 `prompt` 里；每个角色的提示词以不带数字的 `girl`、`boy` 或 `other` 开头。
- 不写位置时，模型大致按角色的顺序从左到右、从上到下摆放。`position` 指定中心点；V5 任意位置，V4.5 会落到 5×5 的格子上。位置不要和角色顺序矛盾，也不要挨得太近，否则特征会串。
- 特征串了：在被串的角色的 `negativePrompt` 里写上对方的特征，例如蓝发角色写 `red hair`。两个角色共有的词也尽量少写。
- 互动可以用前缀标明谁主动：`source#hug`（抱人的）、`target#hug`（被抱的）、`mutual#hug`（互相抱）。不总是可靠，再在 `prompt` 里用一句话说清楚。
- 已有角色写成 `名字 (作品名)`，全部小写英文。原创角色就把外貌写全，并考虑用 `references` 保持一致。

## 画面里的文字

把 `text, english text`（或 `japanese text`、`chinese text`）写进提示词，用一句话说明文字在哪、什么样子，然后在 `prompt` **最末尾**写 `Text: ` 加要画的文字；几处文字之间空一行。短文字没画出来时传 `qualityTags: false`，因为自动加的质量词里有 `no text`。

```
1girl, cafe, holding a sign, text, english text. She holds up a wooden sign with neat white letters. Text: OPEN
```

## 画风词表

| 想要 | 写 |
| --- | --- |
| 平涂 | `flat color`、`clear lines`、`sharp outlines` |
| 线条 | `lineart`、`thick lines`、`thin lines`、`colored lineart` |
| 厚涂 | `thick coating`、`no lineart`、`cinematic lighting`、`faux traditional media` |
| 水彩 | `watercolor (medium)`、`traditional media`、`soft edges` |
| 油画 | `oil painting (style)`、`brush strokes`、`canvas texture` |
| 素描 | `sketch`、`pencil sketch`、`crosshatching`、`greyscale`、`monochrome` |
| 3D、写实 | `3d`、`blender (medium)`、`realistic`、`photorealistic`、`detailed skin` |
| 像素 | `pixel art`，配 `warm light, bokeh, cozy, nostalgic` |
| 漫画 | `multiple views`（分镜）、`sound effects`、`speech bubble` |
| Q 版 | `chibi` |
| 动画、游戏截图 | `official art`、`anime screencap`、`anime coloring`、`game cg` |

- 用作品的画风：作品名加 `official art, anime illustration`，需要时给作品名加权，例如 `1.4::sousou no frieren ::`。
- 画师标签写成 `artist:名字`，先用 `nai_lookup` 查有没有。几位画师混用时压低权重。作者没有点名画师时，用上面的媒介和技法词。
- 像素风不要和画师标签一起用，否则会变成高分辨率的假像素。

## 参数

- 先用默认的 28 步调提示词。满意之后、作者也愿意花 Anlas 时，才加步数或放大尺寸。
- `guidance`：V5 默认 7，V4.5 默认 5。颜色太艳、边缘发硬就降低，不听提示词就略微提高。
- 尺寸：竖图 832x1216，横图 1216x832，方图 1024x1024，宽幅 1344x768。
- 固定 `seed`、只改一两个词，最容易看出那个词的作用。

## 模板

单人插画：

```
prompt: 1girl, upper body, night, rain, city street, neon lights, wet pavement, depth of field, cinematic lighting, high complexity
characters: girl, silver hair, long hair, blue eyes, black trench coat, holding umbrella, looking at viewer, faint smile
```

两人互动：

```
prompt: 1girl, 1boy, kitchen, summer afternoon, warm light, cowboy shot, side-by-side. She wipes watermelon juice from the corner of her mouth with the back of her hand and turns to take the slice he is holding out to her.
characters: girl, black hair, short hair, white sundress, sitting on counter, smile
characters: boy, brown hair, rolled up sleeves, apron, standing, holding a slice of watermelon
```

小说场景、没有人物：

```
background dataset, no humans, ancient mountain temple at dawn, sea of clouds, stone stairs covered with moss, red maple leaves, volumetric lighting, wide shot
```

书籍封面（给书名留出位置）：

```
prompt: 1boy, from behind, full body, standing on a cliff, vast starry sky, small figure, empty sky in the upper third, dramatic lighting, high complexity
characters: boy, black hair, long dark cloak fluttering in the wind, sword on back
```
