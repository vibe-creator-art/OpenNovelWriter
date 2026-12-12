# 宠物包格式

宠物用 Codex 社区宠物包的格式，ONW 原样安装和播放。

## 精灵图

- 格式：PNG 或 WebP，透明背景，四个角完全透明。
- 8 列。`pet.json` 没有 `spriteVersionNumber` 或者是 `1` 时是 9 行动作；是 `2` 时是 11 行，多出的两行是 16 个视线方向。其他值无效。
- 尺寸只能是下面四种：

  | 版本 | 1 倍（每格 192×208） | 2 倍（每格 384×416） |
  | --- | --- | --- |
  | 1（9 行） | 1536×1872 | 3072×3744 |
  | 2（11 行） | 1536×2288 | 3072×4576 |

- 没用到的格子完全透明；完全透明的像素颜色值也要是 0。
- 第 2 版第 0 行第 6 列是静止的正面帧。
- 不要加文字、间隙、边框、网格线、格子外的阴影或多余的帧。

本技能做出来的都是第 2 版：新宠物 2 倍（3072×4576），升级旧图时保持原来的倍数。制作过程中的 9 行图集 `final/spritesheet.webp` 只是中间产物，不能安装。

## 包

`artifacts/` 里的一个目录。`pet.mjs package` 把它写成 `<run>/package/`：

```text
<run>/package/
├── pet.json
└── spritesheet.webp
```

`pet.json`：

```json
{
  "id": "pet-name",
  "displayName": "Pet Name",
  "description": "One short sentence.",
  "spriteVersionNumber": 2,
  "spritesheetPath": "spritesheet.webp"
}
```

- `id` 用小写字母、数字和连字符，最长 64 个字符。
- `displayName` 最长 80 个字符，`description` 最长 300 个字符。
- `spritesheetPath` 是包目录里的一个 PNG 或 WebP 文件名，不能带子目录；图片不超过 20 MiB。

校验通过后用包目录调用 `install_pet`，不要自己把包复制到别处。同 id 的宠物已经装过时要传 `replace: true`。
