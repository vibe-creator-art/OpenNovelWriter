---
name: "星光-Agent直写"
description: "使用星光预设（预设-星光续写）的当前默认配置，在普通对话中由当前 Agent 直接撰写章节正文并落稿，无需绑定或调用外部模型。当用户希望直接用当前 Agent 模型配合星光文风与规则续写正文时使用。"
---

## 定位与原则

本技能用于让当前 Agent **自己直接按星光预设写正文**，不询问是否使用外部模型、也不调用 `run_llm`。星光预设的文风、视角、节奏、篇幅、描写增强、附加设定与推演配置统一由用户在星光悬浮窗里设定的默认值驱动；除非用户本轮明确提出临时修改，否则原样沿用默认配置。

## 准备提示词与上下文

1. 默认使用用户提示词库中的 `预设-星光续写`（若用户指定了自己二改的星光提示词名称，改用该名称）。
2. **默认选项沿用与临时覆盖**：
   - 用户没有要求临时更改文风、节奏、篇幅、视角或附加设定时，**不要传入这些 `inputs`**，让 `compose_chapter_continuation` 自动沿用星光悬浮窗保存的默认值。
   - 仅当用户在本轮明确提出临时调整（如“这段改用日轻文风”“字数写到 2500”“开启群像演绎”“关闭思考面板”等）时，才先调用 `export_prompt` 导出该提示词以读取精确的选项 ID，再仅覆盖用户提到的那几项输入：
     - 单选/多选下拉传 `{ "dropdownOptionIds": ["导出定义中的选项ID"] }`；`篇幅` 临时指定具体字数时可传 `{ "text": "2500字" }`（与下拉选项二选一）。
     - `输出思考面板` 为复选框，传布尔值。
3. 整理 `instruction`：概括本段要发生的核心事件、出场人物、关键转折、收束节点及用户的特别要求；不要把“写入哪一章”“使用星光直写”等操作步骤放进 `instruction`。
4. 定位写入位置：在 `novel/chapters.md` 里按章号或章名找到目标 `chapter_id`，再读取该章正文投影确定 `afterParagraph`：
   - 接着章末续写时，传入章末的唯一原文。
   - 空章节起笔或写入章首时，省略或传空字符串。
   - 若用户点名参考其他章节、细纲、词条或片段，通过 `inputs.contentSelection["额外信息"]` 传入 `search_content` 返回的 `target`；它和 `compose_chapter_continuation` 一起用 `tool_search` 加载。

## 拼装并直接撰写

1. 调用 `compose_chapter_continuation`，将拼装后的星光提示词写入当前会话 `artifacts/` 下（如 `artifacts/starlight-direct.md`）。若提示找不到 `预设-星光续写`，提醒用户点击编辑器里的星光悬浮球「一键安装」，或在「提示词 → 官方预设」中克隆 `预设-星光续写`。
2. **直接读取拼装生成的 `.md` 文件**，完整消化其中的 `<core_rules>`、`<narrative_rules>`、`<additional_settings>`、`<execution_rules>`、`<story_setting>`、`<PreviousText>` / `<FollowingText>`、`<Instruction>` 与 `<core_task>`。
3. **不要调用 `run_llm`，不要用 `request_user_input` 询问模型**。由你本人严格遵守星光预设的各项规则、文风质感、视角限知、节奏与篇幅要求直接创作正文。
4. 若拼装结果要求先进行思考推演，可先在内部或草稿中完成梳理，但最终落稿内容只保留纯叙事正文（不要包含 `<Planning>`、`<Content>` 标签、Markdown 语法、元说明或向作者发问的收尾）。

## 保存并提交正文

1. 将最终纯正文保存为当前会话 `artifacts/` 下只含单个 `## assistant` 段的 Markdown 文件（例如 `artifacts/starlight-direct-prose.md`）：
   ```markdown
   ## assistant
   （此处放纯叙事正文，不含标签与解释）
   ```
2. 除非用户明确要求“先在对话里展示、暂不写入正文”，否则先阅读 `edit-manuscript` 技能，再调用 `edit_chapter_content`，通过 `source: { mdPath }` 提交正文（不要在工具参数里重抄长文）：
   - 章末追加或空章起笔时，`old_text` 传空字符串。
   - 章首或章中插入时，按最新正文的唯一锚点（与 `afterParagraph` 对应）做局部替换，并在替换内容中保留原有文字。
3. 完成后用一两句话说明写入了哪一章、覆盖到哪一幕，并附上章节跳转链接，不在对话中重复粘贴全文。
