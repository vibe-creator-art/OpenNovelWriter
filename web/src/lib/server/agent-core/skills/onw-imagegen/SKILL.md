---
name: onw-imagegen
description: 用 OpenNovelWriter 的 generate_images 工具生成或编辑位图，支持文生图、参考图生成、局部修改、蒙版、风格或构图迁移以及多图批量任务。所有生图和改图都走这个工具。
---

# ONW 图片生成

所有生图和改图都用 `generate_images` 工具。它把结果保存到当前会话的 `artifacts/`，返回前端可展示、可再次引用的 `image:` 引用，并在结果里附上生成图片的预览图。

## 图片服务

- 默认（`backend` 不传或传 `"auto"`）：有已登录的 ChatGPT 连接时用 ChatGPT 订阅生图，否则用「设置 → 模型用途」里选的生图模型（图片 API）。两者都没有时工具会报错，照实告诉用户。
- 用户明确要求用 API 时传 `backend: "api"`；明确要求用订阅时传 `backend: "chatgpt"`。其他情况不要指定。
- ChatGPT 订阅每张图约 25–50 秒，多张图会逐张生成，不要因为慢而重试。
- File ID 只能用于图片 API。用订阅时，输入图用本地路径或 URL。

## 工作流程

1. 判断用户要一张图片还是多张图片，并区分新生成与编辑现有图片。
2. **先定用途、比例和构图**：根据图片用途（封面、头像、插图、场景图等）定画面比例和构图，写进提示词，例如「竖版 2:3 构图，人物位于画面左侧三分之一」。ChatGPT 订阅主要按提示词里的描述出图，所以比例和构图必须写在提示词里；同时照常传 `size`。
3. 标明每张输入图的用途，例如编辑目标、身份参考、风格参考、构图参考、合成来源或蒙版。
4. 整理明确的提示词，覆盖主体、构图、风格、光照、限制条件和必须保留的细节。不要擅自增加用户未要求的角色、道具、标志或剧情设定。
5. 本地参考图、编辑目标和蒙版须位于当前会话的 `artifacts/` 中；若图片位于其他位置，复制到 `artifacts/image-inputs/`，不要修改原文件。URL 可直接作为输入。
6. 在 `artifacts/images/` 下选一个新的小写输出目录路径（上级目录会自动创建）。不要提前创建最终输出目录，也不要复用已有目录。
7. 按下方的单图或批量流程调用 `generate_images`。
8. 看结果里的预览图，确认主体、构图和风格符合请求。**不要检查尺寸**：图片服务可能不按 `size` 出图，这是正常的，不要因为尺寸不同而重画。工具或上游返回错误时不要声称成功。
9. 最终回复中让工具返回的 `suggestedLink` 单独占一行，不要向用户展示 artifact 的绝对路径。

## 修改已生成的图片

用户要求修改时，把上一张图（manifest 里对应的文件路径）作为 `images` 的编辑目标传回 `generate_images`，提示词写清要改的地方和必须保留的部分。一次只改一处，改完看预览图再决定下一步。不要从头重新生成，除非用户要求。

## 单张输出

用户只要求一张图片时，直接调用 `generate_images`，不要创建批量 JSON。

参数：

- `directoryPath`：`artifacts/images/` 下尚不存在的新目录绝对路径。
- `prompt`：最终提示词。
- `id` 与 `label`：稳定的小写文件 id 和人类可读名称。
- `images`：可选的图片输入数组。每项可为本地 artifact 路径字符串，或指定 `path`、`imageUrl`、`fileId` 三者之一的对象；对象可加 `role` 说明用途，例如 `{ "imageUrl": "https://example.com/reference.png", "role": "风格参考" }`。支持混合输入；`imageUrl` 也支持 PNG/JPEG/WebP 的 base64 data URL。
- `mask`：可选的局部编辑蒙版路径，或指定 `path`、`imageUrl`、`fileId` 三者之一的对象；第一张输入图视为编辑目标。
- 用户需要时再传 `size`、`quality`、`background`、`outputFormat`、`outputCompression`、`moderation` 和编辑参数 `inputFidelity`。

固定使用 `n: 1`。用户要求多个版本时改用批量流程。

## 多张输出

只有用户明确要求多张图片或多个版本时，才在 `artifacts/image-jobs/` 下写批量任务 JSON，再以 `jobPath` 和新的 `directoryPath` 调用 `generate_images`，不要同时传 `prompt`。别的技能或脚本已经写好任务文件时（例如宠物技能），直接用它的 `jobPath`。

JSON 结构：

```json
{
  "title": "NPC 头像",
  "size": "1024x1024",
  "quality": "auto",
  "outputFormat": "png",
  "items": [
    {
      "id": "npc-alo",
      "label": "阿洛",
      "prompt": "阿洛的方形角色头像……",
      "images": [
        { "path": "image-inputs/style.png", "role": "风格参考" }
      ]
    },
    {
      "id": "npc-lin",
      "label": "林月",
      "prompt": "林月的方形角色头像……"
    }
  ]
}
```

顶层选项是所有任务项的默认值。每个任务项可以覆盖 `size`、`quality`、`n`、`background`、`outputFormat`、`outputCompression`、`moderation` 或 `inputFidelity`，也可以提供自己的 `images` 和 `mask`。任务项 id 必须唯一，只使用小写字母、数字、点、下划线和连字符。

仅在同一任务项确实需要多个版本时设置该项的 `n`。整个批次最多生成 64 张图片。

生成开始前会先检查所有任务项的输入图，有一项找不到就整批不生成。生成中个别任务项失败时，其余的照常保存，结果的 `failed` 列出失败的项；只为失败的项另写任务文件、换新目录重试，不要整批重来。

## 参数规则

- 纯文本请求是新生成；只要提供输入图或蒙版，就是编辑。
- 单次最多传 16 张输入图，本地文件每张不超过 50 MB。本地文件在需要时会转为 data URL，每个 data URL 长度不能超过 20971520 个字符。
- 未指定构图尺寸时使用 `size: "auto"`。自定义宽高都必须是 16 的倍数，最长边不超过 3840，长宽比不超过 3:1，总像素数在 655360 到 8294400 之间。`size` 只是请求，结果尺寸以服务实际产出为准。
- `quality` 默认使用 `"auto"`，可选 `"low"`、`"medium"`、`"high"`、`"xhigh"` 和 `"max"`，按用户要求选择。服务可能使用与请求不同的质量，结果里会报告实际值。
- `background` 支持 `"auto"`、`"opaque"` 和 `"transparent"`；透明背景须使用 PNG 或 WebP，输出格式默认 PNG。
- `inputFidelity` 可设为 `"high"` 或 `"low"`，仅用于编辑请求；未指定时不发送，让图片服务采用默认值。
- `moderation` 未指定时采用服务默认值 `"auto"`。`outputCompression` 仅用于 JPEG/WebP，未指定时采用服务默认值 100。
- 蒙版必须与第一张输入图格式和尺寸一致，并包含 alpha 通道。ChatGPT 订阅不严格遵守蒙版，蒙版外的区域也可能被改；用订阅时提醒用户这一点。
- 直接报告上游错误，不要静默改用其他图片服务或纯文本生成。

## Artifact 引用

工具返回一个画廊引用，例如 `image:images/npc-portraits/manifest.json`，以及每张图片的单项引用，例如 `image:images/npc-portraits/manifest.json#npc-alo`。

后续用户消息带有 `image:` 引用时，读取对应 manifest；若带 fragment，则选择指定 id 的任务项，再把该项的图片文件作为编辑目标或参考图传回 `generate_images`。
