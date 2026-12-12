# 词条文件的各节和工具参数

`novel/terms/<标题>.md` 里的每一节对应 `create_term`、`edit_term` 的一个参数。同目录下的 `example-term.md` 是所有字段都填满的例子。

| 文件里的节 | 工具参数 | 说明 |
| --- | --- | --- |
| 备注 | `subtitle` | 一行短语 |
| 分类 | `categoryId` | 文件里显示分类名，参数传 id |
| 颜色 | `color` | 可选；`black` 表示没有强调色 |
| 标记 | `tags` | 可选 |
| 别名 | `aliases` | 字符串数组，一项一个名字（文件里用逗号隔开显示），正文里会被识别 |
| 描述 | `description` / `descriptionMdPath` 整段替换；`descriptionEdits`（只有 `edit_term` 有）改其中几句 | Markdown，相对静态的设定 |
| 经历 | `experiences` / `appendExperiences` | 一行一条，按故事时间排 |
| 关系 | `relationOps`（只有 `edit_term` 有） | 传对方的 `term_id` |
| 资料页笔记、外部链接、追踪状态 | 没有参数 | 只能由作者在 App 里维护 |

## 分类 id

`characters`、`locations`、`items`、`lore` 总是可用。预设分类（`preset_skills`、`preset_talents`、`preset_realms`）和自定义分类只有小说已经启用才有效：从同一分类里已有词条文件的 `category_id` 注释里抄。不传时是 `characters`。

## 清空一个字段

- `subtitle`、`description` 传空字符串；`aliases`、`experiences`、`tags` 传空数组。
- `color` 不接受空字符串，去掉强调色传 `"black"`。
- `title`、`categoryId` 不能清空，只能改成另一个有效值。
- `relationOps` 传空数组什么都不做，删除关系要用 `action: "delete"`。
