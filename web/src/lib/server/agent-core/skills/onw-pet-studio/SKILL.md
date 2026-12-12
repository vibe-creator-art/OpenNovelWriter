---
name: onw-pet-studio
description: 制作、升级、校验和安装 Agent 宠物（Codex 社区宠物包格式，新版会跟着鼠标看 16 个方向）。用户要做一只宠物、把角色图变成宠物、把旧宠物升级成新版、修复或校验宠物包，或者从网址、压缩包安装社区宠物时使用。
---

# ONW 宠物工作室

宠物是一张 8 列的精灵图。这里做出来的都是新版（`spriteVersionNumber: 2`）：11 行，前 9 行是动作，后 2 行是 16 个视线方向；新宠物每格 384×416（2 倍），整张 3072×4576。包的格式见 `references/pet-contract.md`，各行的动作和播放时机见 `references/animation-rows.md`，验收标准见 `references/qa-rubric.md`。制作、升级或修复前先读这三个文件。

## 脚本

所有确定性的步骤都由 `scripts/pet.mjs` 完成，用 `node` 运行，bash 和 PowerShell 里写法相同。下面命令里的 `<skill>` 换成本技能目录（这个 SKILL.md 所在目录）的绝对路径，`<run>` 是这只宠物的工作目录，必须在 `artifacts/` 里。

- 每条命令输出一段 JSON。里面的路径都相对当前工作目录，可以原样传给工具和下一条命令。
- 输出里有 `next` 时，它就是下一步要调用的工具和参数（`generate_images` 的 `directoryPath` 和 `jobPath`），照原样传。
- 输出里有 `suggestedLink` 时，把它单独放一行给作者看，它会显示成图片。
- `ok` 为 `false` 时按 `error` 改了再来。`valid` 为 `false` 时退出码是 1，照样读 JSON 里的 `errors`。
- 不要手工摆放帧、改图集、改脚本写出的任务文件和记录。要你写的只有下面提到的几个 `qa/` 文件。
- 每一步都会检查它依赖的东西是不是最新的；不是最新的会在 `error` 里说该先跑哪条命令。输出里的 `cleared` 是因此删掉的旧结果，不用处理。

## 图片和透明背景

- 所有图片都用脚本写的任务文件生成，任务文件里已经设好透明背景和 PNG。不要自己另写提示词，整个制作过程用同一个图片服务，不要中途改 `backend`。
- 图片服务可能不按 `size` 出图，不要因为尺寸重新生成。
- 脚本会检查每一张原图：要有 alpha 通道、有完全透明的背景、有可见的内容、四个角几乎全透明。不通过时输出里有 `nativeAlphaFailures`。原图留着不动，先告诉作者，作者同意后才能花钱重新生成。不要自己抠图、去背景或改边缘。
- 数值检查通过也要看图：透明边框里画了一块有底色的面板也不合格，同样先问作者。
- 生成失败、没有返回图片的行（`generate_images` 结果里 `failed` 列出的），用 `retry --short`（视线行用 `look --row <行> --short`）换一个精简提示词重试一次；还失败就停下来告诉作者。

## 作者给的图片

作者在对话里附上的图片会按顺序存成 `artifacts/attached-image.png`、`artifacts/attached-image-2.png`……（扩展名跟原图一样），消息末尾会列出这些路径。参考图把列出的路径传给 `prepare --reference`，要升级的旧精灵图传给 `prepare --from-atlas`。回形针上传只收文档，不收图片；需要图片时请作者直接在对话里附上。

## 安装社区宠物包

1. 把文件下载到 `artifacts/`。社区详情页的 ZIP 地址可能在 JSON-LD 的 `downloadUrl` 里，否则用作者给的直链。解压后让 `pet.json` 和它写的图片在同一个目录里。
2. 不要运行包里的任何脚本或程序，只看 `pet.json` 和图片。
3. 作者要求校验时，运行 `node "<skill>/scripts/pet.mjs" check --package <包目录>`，把输出的 `suggestedLink` 单独放一行给作者看。
4. 用包目录调用 `install_pet`。9 行的旧版包和 11 行的新版包都能装，1 倍、2 倍都可以。同 id 的宠物已经装过时工具会报错；作者同意覆盖后再传 `replace: true`。
5. 告诉作者装好的宠物名字，可以在「小说设置 → Agent」里选它。

## 制作新宠物

一只宠物至少要生成 13 张图：1 张基础形象、9 行动作、1 张四方向图和 2 行视线。用 ChatGPT 订阅时每张 25–50 秒，9 行一次生成要好几分钟，视线部分要一步一步来。开始前告诉作者大概要多久。

### 一、基础形象和 9 行动作

1. 和作者确认名字、外形和风格。有参考图就请作者在对话里附上。
2. 准备工作目录：

   ```bash
   node "<skill>/scripts/pet.mjs" prepare --run <run> --id <id> --name "<名字>" --description "<一句话介绍>" --notes "<稳定的外形描述>" [--reference <参考图>]... [--style auto] [--style-notes "<风格补充>"]
   ```

   - `<run>` 用 `artifacts/pets/<id>` 这样的新目录。
   - `<id>` 只用小写字母、数字和连字符，安装后就是宠物的 id。
   - `--notes` 用英文写所有行都要保持一致的东西：体型、脸、配色、服装、固定道具。
   - `--style` 可选 `auto`、`pixel`、`plush`、`clay`、`sticker`、`flat-vector`、`3d-toy`、`painterly`。
3. 按 `next` 生成基础形象，给作者看。作者不满意就改描述后换一个新 `<run>` 重新 `prepare`，或者把那张图作为编辑目标改一次。
4. 作者认可后定下基础形象：`node "<skill>/scripts/pet.mjs" base --run <run> --image <认可的那张图>`。`--image` 直接传 `generate_images` 结果里那张图的 `ref`（形如 `image:…/manifest.json#base`），也可以传图片路径。再按 `next` 一次生成 9 行。行生成之后，这个 `<run>` 的基础形象就不能再换了。
5. 合成：`node "<skill>/scripts/pet.mjs" build --run <run> [--stable-slots <状态>]...`。它切帧、检查每一帧、合成前 9 行并校验，同时生成总览图和每行的动画预览。`states` 里每一行有自己的 `errors` 和 `warnings`。
6. 看 `<run>/qa/contact-sheet.png`，按 `references/qa-rubric.md` 检查，把 `suggestedLink` 给作者看。`warnings` 每一条都要在总览图上对一下。「much smaller than the row median」通常是少画了一个姿势，脱离身体的耳朵、道具或碎点被当成了一帧，这一行要重做。
7. 重做不合格的行：`node "<skill>/scripts/pet.mjs" retry --run <run> --state <状态>[,<状态>]... [--note "<英文写要改的地方>"]`，按 `next` 生成，再 `build`。每一行以最新一次生成为准。
   - 宠物左右对称、道具不分左右手、作者也同意时，可以用 `mirror-left --run <run> --note "<为什么可以镜像>"` 把最新的向右跑镜像成向左跑，再 `build`。之后重做了向右跑，要重新镜像。
   - 原图里大小和位置都稳定、切出来的帧却忽大忽小时，用 `build --stable-slots <状态>` 换一种切法，不用重新生成。跳跃那行看不出跳起来时也可以试 `--stable-slots jumping`：高度保住了，但这一行的宠物会小一些，给作者看过预览再定。
8. `build` 的 `valid` 为 `true`、作者也认可总览图后，进入视线部分。这时的 9 行图集只是中间产物，不要安装。

### 二、视线（第 9、10 行）

1. 写 `<run>/qa/look-mechanics.md`：这只宠物看向四周时最自然的动法。用英文写，不超过 6000 个字符，它会原样贴进每一条视线提示词。写清楚：
   - 哪里不动（通常是脚、底座或下半身），什么带头看（眼睛、脸、头），什么跟着动，什么会弯、转、挤压；
   - 眼睛怎么动：整个眼球转、眼皮变形，还是在固定的表面上移动画出来的五官；
   - 道具挂在哪里，硬的还是软的，跟着身体还是稍微滞后；
   - 上（000）、右（090）、下（180）、左（270）四个方向各是什么姿势，哪一侧身体露得更多、哪些部位被挡住；
   - 每 22.5° 一步，各部位移动的幅度大致相同。

   不要整只旋转、倾斜整只宠物，不要换成新画的眼睛。用作者的语言把要点讲给作者听，作者同意后再继续。
2. 四个方向：`node "<skill>/scripts/pet.mjs" look --run <run>`，按 `next` 生成，再 `anchors --run <run>`。把 `suggestedLink` 给作者看。四张都要一眼看得出方向：000 向上，090 向屏幕右边，180 向下，270 向屏幕左边（都按看屏幕的人的左右算，不是宠物自己的左右）。
   - 脚本报某个方向贴边、太空，或者你看着方向不对：只重做那几个方向，`look --run <run> --direction <度数>[,<度数>]`，按 `next` 生成，再 `anchors`。
   - 四个方向都报贴边，通常是整张图带了一层半透明的雾，用 `look --run <run>` 重新生成整张。
3. 第 9 行：`look --run <run> --row 9`，按 `next` 生成，再 `register --run <run>`。它把 8 个姿势按待机第一帧的大小和落脚点对齐。看 `suggestedLink`：从 000 到 157.5 要顺时针连贯地转过右半圈，大小和位置不跳。`valid` 为 `false` 或者你看着不合格，就带上 `--note` 重新 `look --row 9`，再 `register`。
4. 第 10 行：`look --run <run> --row 10`，按 `next` 生成，再 `assemble --run <run>`。它用第 9 行同样的缩放对齐第 10 行，合成 11 行图集并校验，再做一张盲测图。`valid` 为 `false` 时按 `errors` 重新生成第 10 行，再 `assemble`。
5. 盲测，在看任何带标注的方向图之前做：
   - 用读取工具只看 `blindSheet`（`qa/direction-blind-pairs.png`）。每一对标着 `horizontal-N` 或 `vertical-N`，后面是 `a`、`b`。horizontal 判断看向 `screen-left` 还是 `screen-right`，vertical 判断 `up` 还是 `down`，看不出就写 `ambiguous`。两张看着同向就写一样的，不要凑成一左一右。
   - 不要打开 `qa/direction-blind-answer-key.json`，也不要回头翻生成结果去对号。
   - 把判断写进 `<run>/qa/direction-blind-verdicts.json`，每一对都要有：

     ```json
     {"pairs":[{"pair":"horizontal-1","A":"screen-left","B":"screen-right","reason":"pupils and nose on the left of the head in A"}]}
     ```

   - 运行 `blind --run <run>`。输出里没有 `directionSheet` 时是文件本身有问题（缺了哪一对、用错了词），按 `errors` 改好再运行，这时还不算数。有 `directionSheet` 后判断就锁定了，不能再改。
   - 锁定后 `valid` 为 `false`，说明上下或左右这两组基本方向没认出来或认错了，必须重新生成那一行（000、090 在第 9 行，180、270 在第 10 行）：重做第 9 行要接着 `register`、`look --row 10`、`assemble`，重做第 10 行接着 `assemble`，然后重新盲测。`warnings` 是中间方向的疑问，下一步对着标注图核对。
6. 标注复核：看 `blind` 的 `suggestedLink`（方向图、视线循环动画和总览图），也给作者看。把 16 个方向逐个写进 `<run>/qa/direction-semantics.json`：

   ```json
   {"directions":[
     {"direction":"000","verdict":"pass","expected":"up","observed":"eyes and head tilt up","reason":"reads as up at pet size"},
     {"direction":"022.5","verdict":"warning","expected":"up-right","observed":"eyes up, slightly right","reason":"horizontal cue is subtle; the loop still reads","horizontal":"pupils just right of centre","vertical":"eyes raised, head tilted up"}
   ]}
   ```

   - `verdict` 是 `pass`、`warning` 或 `fail`。`expected` 依次是：000 up；022.5、045、067.5 up-right；090 right；112.5、135、157.5 down-right；180 down；202.5、225、247.5 down-left；270 left；292.5、315、337.5 up-left。
   - 四个基本方向以外的 12 个还要分别写 `horizontal` 和 `vertical`：在图上看到的左右和上下证据。
   - 怎么判 `fail`、什么只算 `warning`，见 `references/qa-rubric.md`。有 `fail` 就重做它所在的那一整行，不能只换一格。
   - 接受了某个小问题（比如盲测里中间方向的疑问、连续性提示但看不出跳动），可以记进 `<run>/qa/blind-review-resolution.json`：`{"resolutions":[{"decision":"accept","severity":"minor","failed_checks":["…"],"evidence":"标注图上看到的证据","reviewed_by":"parent"}]}`。作者看过并同意的写 `"user"`。大问题不能这样放过。
7. 打包：`node "<skill>/scripts/pet.mjs" package --run <run>`。它检查盲测、复核记录和图集，写出 `<run>/package/` 并按安装的规则校验。`valid` 为 `true`、作者也认可后，用输出的 `package` 目录调用 `install_pet`。
8. 告诉作者宠物装好了，可以在「小说设置 → Agent」里选它；宠物待机时会看向鼠标。

同一个问题重做两次还在，就不要再换着说法重试，停下来和作者商量：改 `look-mechanics.md`、简化道具或动作，或者接受现状。

## 升级旧宠物

作者想让 9 行的旧宠物也会看鼠标时，有两种做法，先问作者选哪种：

- **只补视线**：保留原来的 9 行，只生成视线部分，至少 3 张图。图集保持原来的倍数：1536 宽的旧图做出 1536×2288，3072 宽的做出 3072×4576。
- **整只重做**：按「制作新宠物」从头做，把旧宠物的图作为参考图。做出来是 2 倍的新图，动作也会重新画。

只补视线的做法：

1. 请作者在对话里附上旧宠物的精灵图（1536×1872 或 3072×3744 的 PNG 或 WebP）。
2. 准备：

   ```bash
   node "<skill>/scripts/pet.mjs" prepare --run <run> --from-atlas <附上的图> --id <id> --name "<名字>" --description "<一句话介绍>" [--reference <参考图>]...
   ```

   它检查透明背景和前 9 行，把 `suggestedLink` 给作者看。`<id>` 用要替换的那只宠物的 id。
3. 从「二、视线」第 1 步做到第 7 步。这种目录不能用 `base`、`retry`、`mirror-left` 和 `build`。
4. 安装时作者同意覆盖原来那只，就传 `replace: true`。

## 修改已经装好的宠物

作者自己做的宠物：回到原来的 `<run>`。
- 改动作行：用 `retry` 重做，`build` 通过后从 `register` 开始把视线部分重新对齐、合成、盲测、复核和打包（脚本会提示要重做哪几步）。
- 改视线：带 `--note` 重新 `look --row 9` 或 `--row 10`，再接着做后面的步骤。
- 最后调用 `install_pet` 并传 `replace: true`，宠物列表会立即换成新的图。
