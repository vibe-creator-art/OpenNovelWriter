---
name: edit-prompts
description: 创建、修改、删除 OpenNovelWriter 提示词和组件，或把酒馆/SillyTavern 等外部预设转换成 OpenNovelWriter 提示词。当用户要求新增提示词、改写提示词、调整输入或宏、重构组件、删除提示词、导入或迁移外部提示词预设时，先读本技能。只是运行已有提示词时不需要本技能。
---

# 提示词的创建、修改与删除

提示词存储在 OpenNovelWriter 中，不要直接修改数据库或内置预设资产。使用 `export_prompt` 把需要参考或修改的定义导出到 `artifacts/`，在其中编写 change-set，先校验，得到用户确认后再应用。

## 开始前

1. 已知目标名称时，用 `export_prompt` 的 `name` 导出该提示词及依赖组件；需要查找可复用内容时，省略 `name` 导出用户库。先读 manifest 中的描述和引用关系，再按需打开定义文件，不必读取全部正文。
2. 创建或编辑模板前，必须阅读 [references/prompt-macros.md](references/prompt-macros.md)。模板只能使用其中列出的 Nunjucks 子集，`for`、`macro`、方法调用等其他写法都会被校验拒绝。
3. 转换酒馆/SillyTavern 预设时，还必须阅读 [references/sillytavern-present.md](references/sillytavern-present.md)。原始 JSON 先运行 `scripts/extract-sillytavern-preset.mjs <input.json> --list-profiles`；用户选定 profile 后，再运行 `scripts/extract-sillytavern-preset.mjs <input.json> <output.json> --profile <index>`。
4. 修改已有提示词前，以导出文件中的 `id` 和 `updatedAt` 为准。不要根据名称猜 id。

## 导出定义

每次调用 `export_prompt` 都必须提供 `directoryPath`，指向当前会话 `artifacts/` 下尚不存在的目录。其余参数决定导出范围：

| 参数 | 导出内容 |
| --- | --- |
| 不传 `name` 和 `source` | 全部用户提示词和组件 |
| `name: "提示词名称"` | 指定用户提示词或组件，以及递归引用的组件 |
| `source: "builtin"` | 全部内置预设包 |
| `source: "builtin", name: "预设-通用续写"` | 指定内置预设包，包含入口和组件 |

`source` 默认为 `library`。名称去除首尾空格、不区分大小写，其余部分精确匹配；找不到时不会切换来源。工具返回 `manifestPath`，定向导出还返回 `entryPath`；完整定义保存在文件中。用户库索引保留其他提示词对组件的引用，即使这些提示词未被导出。修改共享组件前，按需另行导出并检查受影响的提示词。

内置预设是参考包，不是用户库中的可编辑记录。需要参考最新内置内容时显式使用 `source: "builtin"`；导出结果是当时的快照。复用其中的组件前，先检查用户库；缺少的组件与新入口一起放入 change-set，不重复创建已有组件。

## 基础上下文

先确定目标类别，再选择适合任务的参考提示词。

用户提供酒馆/SillyTavern 等外部预设时，默认执行忠实迁移。只有用户明确要求“提炼外部预设的内容，并将其融合或扩写到某个基础预设中”时，才可以把基础预设作为内容框架。否则，不得以基础预设为骨架去补写、扩写或重组外部预设的局部内容；不得复制、改写、仿写或拼接基础预设中的任何文字片段、规则、标签、默认输入或表达。迁移结果的内容只能来自用户提供的外部预设、用户明确要求新增的内容，以及完成宏和格式转换所必需的 ONW 结构。

用户口头描述创建需求时，优先参考用户库中的相关提示词和组件。需要内置示例时，导出“预设-通用续写”（`chapter_continuation`），再按实际任务修改。

- `chapter_continuation`：除非用户明确要求省略，否则默认完整使用当前指令、指令提及词条、前文、故事摘要、卷纲和章纲；资料选择仅在用户明确需要额外资料时添加。
- `component`：只承载确实会被复用的片段。不要为了拆分而拆分，不要复制已有组件。

## 创建和编辑

1. 明确用户要解决的任务、目标类别、输出内容以及需要暴露给作者的选项。
2. 优先复用导出库中的组件。只有一段内容会被多个入口或多个选项共同使用时才新建组件。
3. 为真正需要频繁调整的参数创建输入：二元设置用 checkbox；语义互斥、同时只能启用一个的候选项用单选 dropdown；同类型但彼此不冲突、允许叠加生效的候选项用多选 dropdown。必须阅读候选内容和源说明后判断，不能只凭相同图标认定互斥。外部预设迁移时，输入必须对应源预设中的候选项或用户明确提出的参数，不能自行补充。能从源预设当前启用项或原始值推断的默认值必须预填；有足够默认值的输入不得标为必填，只有确实需要作者首次决定且没有合理默认值时才设为必填。
4. 生成 `open-novel-writer/prompt-change-set` JSON。更新和删除必须带 `id` 与 `expectedUpdatedAt`；更新只在 `set` 中放需要修改的字段。
5. 把 change-set 存成 `artifacts/` 下的 `.json` 文件，先调用 `apply_prompt_changes`，传 `jsonPath` 和 `mode: "validate"`。修复所有错误（各类型的含义和改法见 prompt-macros.md 的“错误”一节），逐条确认 `missing_input` 警告，并把将创建、修改、删除的提示词、组件复用、输入设计和重要取舍告诉用户。
6. 必须取得用户明确同意后，才用同一个 `jsonPath` 以 `mode: "apply"` 再调用一次 `apply_prompt_changes`。用户最初已明确要求某个简单修改时，该要求本身可视为同意；外部预设迁移、批量变更、改名和删除始终先展示计划。

组件改名时，在同一个 change-set 中显式更新所有 `include` 和 `from … import` 中的组件名；做不到就不要改名。skill 正文中的提示词名称引用需要由作者同步修改。

## 删除

删除不可撤销，只在用户明确要求时执行。删除前检查工具的依赖报告：被其他提示词 include 或作为其他运行入口使用时，先处理引用或停止。不要通过留下同名空组件来模拟删除。

## Change-set 格式

```json
{
  "schema": "open-novel-writer/prompt-change-set",
  "version": 1,
  "operations": [
    { "action": "create", "prompt": { "name": "...", "category": "chapter_continuation", "messages": [], "inputs": [] } },
    { "action": "update", "id": "...", "expectedUpdatedAt": "...", "set": { "messages": [] } },
    { "action": "delete", "id": "...", "expectedUpdatedAt": "..." }
  ]
}
```

新提示词默认不绑定模型、不设为默认。提示词的 `modelRefs`、`modelSetIds`、数据库归属和历史记录不属于 change-set；更新会保留现有模型绑定。

## 完成后

简洁说明实际创建、修改或删除了什么，以及哪些模型绑定或默认选择仍需作者在界面中设置。不要向用户回复内部 artifact 的绝对路径。
