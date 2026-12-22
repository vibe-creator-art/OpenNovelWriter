---
name: edit-terms
description: 新建、修改、删除词条（角色、地点、物品、设定等设定卡），维护词条卡上的关系字段，或把已有图片加进词条画廊。新建词条、改关系、重写长描述或经历之前阅读；只改一两个字段时加载 edit_term，按它的工具说明直接调用；只是查阅时直接读 novel/terms/ 下的文件。
---

# 词条

词条是小说的设定卡。工具是 `create_term`、`edit_term`、`delete_term`、`upload_term_gallery_image`，先用 `tool_search` 把要用的一次加载齐，参数在各自的工具说明里。

## 通用

- `term_id` 和 `category_id` 在词条文件开头的注释里。改已有词条前先读它的文件，在现状上改，不要凭记忆覆盖。
- 归档的词条不能编辑，请作者先在 App 里恢复。
- 各字段对应哪个参数、有哪些分类 id、字段怎么清空，见本技能目录下的 `references/fields.md`。

## 新建

- 作者让你设计新角色、新地点，并且确认要保存时才建。标题在这本小说的活跃词条里必须唯一。
- 作者还在构思时，先确认关键细节，作者让你定的就不用问。动笔前读一两个同类的已有词条，照它们的写法和详略来写；作者说到它和某些场景、事件有关时，先用 `retrieve_story_context` 找到那几段了解；知道确切的名字或原话就用 `grep` 搜。
- 基本的三项是 `title`、`categoryId`、`description`，角色通常再加 `aliases`。其余字段只在作者提到或确有必要时填，不要为了齐全编内容。
- 描述写「是什么样的」（性格、外貌、背景），经历写「发生过什么、有了什么变化」，一条一行短句，按故事时间排。
- `create_term` 不能带关系。先建词条，再用返回的 id 调 `edit_term` 加关系。

## 修改

- 经历用 `appendExperiences` 追加。只有重写或重排时才用 `experiences` 整体替换，替换前先读出现有的列表。
- 关系用 `relationOps`，传对方的 `term_id`：先读对方的词条文件拿到它，不要凭标题写。
- 关系只写一边，对方词条上的反向关系会自动同步，不要对对方再调一次。
- `direction` 以当前词条为视角：`outgoing` 是当前指向对方，`incoming` 是对方指向当前，`bidirectional` 是双向。
- 改描述里的几句话用 `descriptionEdits`：`old_text` 从词条文件的「描述」一节原样复制，在描述里要唯一；空的 `old_text` 把 `new_text` 加成最后一段。整段重写才用 `description`，很长时先写进 `artifacts/` 下的 Markdown 文件，用 `descriptionMdPath` 传。

## 删除和画廊

- 删除不可撤销，还会清掉别的词条指向它的关系，只在作者明确要求时做。作者只是想先收起来，就建议在 App 里归档。
- `upload_term_gallery_image` 只把 `artifacts/` 里已有的图片加进画廊，不生成图片，也不设头像。作者要求「加入画廊」时才用。`onw-imagegen` 生成的图片，传 manifest 里图片文件的路径，不要传 manifest 本身。
