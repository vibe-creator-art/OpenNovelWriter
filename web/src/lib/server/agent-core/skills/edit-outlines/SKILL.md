---
name: edit-outlines
description: 为某一章或某一卷新建、改写、删除细纲（对这一章、这一卷剧情走向的详细规划）。规划后面的剧情、写细纲或改细纲前阅读；只是查阅细纲时直接读 novel/DetailedOutline/ 下的文件。
---

# 细纲

细纲绑定在一个已有的章或卷上，自己没有 id：章纲用 `chapter_id` 定位，卷纲用卷号定位。它和 `novel/outline.md` 不是一回事，后者是已写内容的摘要。

- 作者只给了方向、让你规划后面的剧情时，先在对话里给出规划，和作者商量，作者同意后再写入；作者已经说清楚要写什么，就直接写。
- 要规划的卷、章还没建时，先和作者定下要建几卷几章，按 `edit-manuscript` 技能建好，标题照规划起，再写细纲。
- 工具是 `create_outline`、`edit_outline`、`delete_outline`，用之前一次加载。
- 还没有细纲的用 `create_outline`，已经有的用 `edit_outline`，用错会报错。有没有，看 `novel/DetailedOutline/chapters/<chapter_id>.md` 或 `novel/DetailedOutline/acts/<卷号>.md` 存不存在。
- `edit_outline` 是整篇替换。只改几处时也要先读现有的细纲，把改好的整篇交回去；长的写进 `artifacts/` 下的 Markdown 文件，用 `mdPath` 传，不要带上投影文件的标题和元数据。
- 删除不可撤销，只在作者明确要求时做。
