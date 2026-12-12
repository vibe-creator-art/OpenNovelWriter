# OpenNovelWriter 提示词模板

提示词是一组按顺序排列的消息，每条消息有角色（system、user 或 assistant）和一段模板。类别为 `chapter_continuation` 的提示词是章节续写的入口；类别为 `component` 的是组件，不能单独运行，只在别的提示词按名称 include 它时渲染。

一个提示词的所有消息按顺序作为同一个模板渲染，前面消息里 `set` 的变量在后面的消息里也能读到。但每条消息、每个组件都必须各自是完整的模板：`if` 等块不能在一条消息里开始、在另一条里结束。

模板语言是 Nunjucks 的严格子集，只能用本文列出的写法。保存前的校验和每次渲染都会检查整个提示词及它引用的组件，用到其他写法就报错；有任何错误时，提示词不渲染，也不发送任何内容。

## 语法

| 写法 | 作用 |
| --- | --- |
| `{{ 表达式 }}` | 输出 |
| `{# 注释 #}` | 不输出 |
| `{% if 条件 %}`、`{% elif 条件 %}`、`{% else %}`、`{% endif %}` | 条件 |
| `{% set 名称 = 表达式 %}`、`{% set 名称 %}…{% endset %}` | 变量，见“变量” |
| `{% include "组件名" %}` | 插入组件的输出 |
| `{% from "组件名" import a, b as c %}` | 取出组件里设置的变量，见“变量” |
| `{% raw %}…{% endraw %}` | 其中的文字原样输出，`{{`、`{%` 不执行；`verbatim` 同 |

组件名必须是字符串字面量，按名称匹配，忽略首尾空格和大小写；include 最多嵌套 5 层。

表达式中可以用：

- 字面量：字符串 `"…"`（可用 `\"`、`\n` 转义）、数字、`true`、`false`、`none`，以及数组 `["甲", "乙"]`。
- 名称和固定的字段：`a.b`、`a["b"]`。
- `and`、`or`、`not`，比较 `==`、`!=`、`<`、`>`、`<=`、`>=`，包含 `in`（`"腿部" in inputs.部位`），`is` 测试，算术 `+`、`-`、`*`、`/`、`//`、`%`，拼接 `~`，`甲 if 条件 else 乙`，括号。
- Nunjucks 内置 filter，参数按位置传：`trim`、`replace`、`join`、`length`、`random`、`upper`、`lower`、`first`、`last`、`truncate`、`wordcount`、`default` 等。
- 函数只有 `terms(...)` 和 `range(...)`，直接用函数名调用。`range` 同 Nunjucks 原生（`range(1, 7)` 是 1 到 6），最多 1,000 个元素，超出时渲染报错；常见用法是随机数 `{{ range(1, 7) | random }}`。

没有内容的数据是 `""` 而不是未定义，`default` 不会替换它。给空值换文字写 `{{ chapter.outline or "暂无细纲" }}`。

### 不能写的

- `{% for %}` → 没有循环。数据都是拼好的字符串，直接输出；数组字面量用 `{{ ["甲", "乙"] | join("、") }}`。
- `{% macro %}`、`{% call %}`、`{% block %}`、`{% extends %}` → 复用的片段做成组件再 include；复用的文字存进变量。
- `{% import "组件" as x %}`、`without context` → `{% from "组件" import a %}`。
- `{% filter upper %}…{% endfilter %}` → `{% set x %}…{% endset %}`，再 `{{ x | upper }}`。
- `{% switch %}`、`{% elseif %}` → `{% if %}…{% elif %}…{% else %}…{% endif %}`。
- 方法和其他函数：`x.trim()`、`x.upper()`、`len(x)`、`"、".join(a)` → filter：`x | trim`、`x | upper`、`x | length`、`a | join("、")`。
- 读 JavaScript 属性：`chapter.outline.length` → `chapter.outline | length`。
- 不是字面量的键：`inputs[name]` → `inputs["名称"]`。
- `{% include name %}`、`{% include "组件" ignore missing %}` → `{% include "组件" %}`，组件必须存在。
- 字典 `{"a": 1}` → 分别 `set` 几个变量。
- 关键字参数 `truncate(20, killwords=true)` → `truncate(20, true)`。
- 非内置 filter（`tojson`、`split`、自定义 filter）→ 只用内置 filter。
- `{% set terms = … %}` 等占用保留名 → 换名：`{% set knowledge = … %}`。
- `inputs.目标字数.value` → `inputs.目标字数`。
- `{% if inputs.额外信息 %}`、`{{ inputs.额外信息 }}`（内容选择输入）→ 带字段：`inputs.额外信息.all`。

## 可读的数据

| 名称 | 类型 | 内容 |
| --- | --- | --- |
| `novel.language` | 字符串 | 小说的语言代码，如 `zh-CN`、`en` |
| `novel.storySoFar` | 字符串 | 到当前写作位置为止的故事摘要 |
| `novel.fullSummary` | 字符串 | 全书所有卷摘要和章摘要 |
| `chapter.textBefore` | 字符串 | 写作位置之前的本章正文；位置在章首时是上一章的正文 |
| `chapter.textAfter` | 字符串 | 写作位置之后的本章正文 |
| `chapter.outline` | 字符串 | 当前章的章纲（细纲） |
| `act.outline` | 字符串 | 当前卷的卷纲（细纲） |
| `instruction` | 字符串 | 作者这次的写作指令 |
| `inputs.名称`、`inputs["名称"]` | 依输入类型 | 见“输入” |
| `terms(...)` | 函数，返回字符串 | 见“`terms(...)`” |
| `range(...)` | 函数，返回数组 | 见“语法” |

没有内容（或只有空白）时每个字符串都是 `""`，判断有无内容一律用 `{% if x %}`。正文里的分节符（章内转场）是单独一行 `* * *`。

只有表中这些字段：`novel`、`chapter`、`act`、`inputs` 不能单独使用，不能读表外的字段（`novel.title`），也不能在字符串或布尔值上再读字段。

## 输入

输入是作者在续写面板上填写的参数。它可以定义在入口上，也可以定义在入口直接或间接 include 的组件里，面板和续写都会收集；同名时以入口的定义为准，组件之间按引用顺序取第一个。名称匹配忽略首尾空格和大小写。必填检查只针对模板实际读取的输入。

`inputs.名称` 与 `inputs["名称"]` 相同。名称只由字母（可以是中文）、数字和下划线组成且不以数字开头时才能用点号形式，否则用方括号形式。

| 输入类型 | 模板里的值 |
| --- | --- |
| 自定义（下拉、自由文本） | 字符串。下拉选项取选项的 `content`，为空时取 `label`；多选的各项和自由文本按顺序以空行连接 |
| checkbox | 布尔值，只用于 `{% if %}` |
| 内容选择 | 一组字符串字段，见下表 |

自定义输入直接输出一次，多选也一样，不要为每个选项写一组 `if`；真正要送给模型的完整文字放进各选项的 `content`。

内容选择输入的字段：

| 字段 | 内容 |
| --- | --- |
| `.all` | 所选的全部内容合在一起，包括所选词条 |
| `.manuscript` | 选中的全书、卷和章（含通过标签选中的卷和章），按输入的设置给全文或摘要；全书在前，然后是卷、章 |
| `.snippets` | 选中的片段 |
| `.actOutlines`、`.chapterOutlines` | 作者手选的卷纲、章纲，每项以一行标题开头，如 `第 3 章: 出城 细纲`。当前卷和当前章的细纲即使被选中也不在其中，它们已经在 `act.outline`、`chapter.outline` 里 |

所选词条（包括所选词条标记下的词条）没有单独的字段，用 `terms(inputs.额外信息)` 取。

内容选择输入本身只能出现在两处：作为 `terms(...)` 的参数，或作为 `set` 的整个值（起别名：`{% set extra = inputs.额外信息 %}`）。其他地方都要带字段。别名和它代表的输入受同样的校验：内容选择输入的别名只能读上表的字段，单独使用的限制也相同，判断有无内容写 `{% if extra.snippets %}` 而不是 `{% if extra %}`；自定义和 checkbox 输入的别名不能读字段。一个名称只有在每处定义都是 `{% set 名称 = inputs.X %}` 或指向另一个别名时才算别名，另有其他定义的名称是普通变量，字段不受校验。

新建的内容选择输入允许选所有类型，但不会自动选中任何内容；作者选了的内容也只有模板读取了才会输出。

入口读取了一个没有任何定义的输入时，会得到警告 `missing_input`，该输入读作 `""`；读取发生在它引用的组件里也一样，警告指出第一处读取的位置。这通常是名字写错或忘了定义。输入可以定义在入口上，也可以定义在它引用的组件上，所以组件读取的输入有没有定义，由使用这个组件的入口决定，组件本身不会因此得到警告。`apply_prompt_changes` 里，写入的入口照常报告这个警告，没写入的入口只报告这次改动新带来的；写入的组件如果还没有被任何入口引用，而它读取了自己没有定义的输入，会得到一条不阻止的提示，列出这些输入，引用它的入口要定义它们。

## `terms(...)`

返回一段字符串：选出的每个词条的完整词条块，以空行分隔；没有词条时是 `""`。

| 参数 | 选出的词条 |
| --- | --- |
| 字符串，如 `instruction`、`chapter.outline`、`extra.manuscript` | 文中提到了标题或别名的词条 |
| 内容选择输入本身或它的别名，如 `extra` | 作者在这个输入里选的词条，以及所选词条标记下的词条 |
| 数组 | 展开后逐项按上面两行处理 |
| 其他值 | 忽略 |

所有参数选出的词条按首次出现的顺序去重，再加上设为始终包含的词条，去掉设为从不包含的和已归档的。所以 `terms()` 不带参数也会返回始终包含的词条。所有来源放进同一次调用：分两次调用时，两次都选中的词条会输出两遍。

常用的调用是 `terms(instruction, extra, act.outline, chapter.outline, extra.actOutlines, extra.chapterOutlines)`（`extra` 是内容选择输入的别名），完整写法见“完整示例”的 `TermKnowledge` 组件。

## 变量

```nunjucks
{% set style = "冷峻克制，少用比喻" %}
{% set rules %}
	只写正文，不写解释。
	{% if inputs.启用planning %}
		先在 <Planning> 中写计划。
	{% endif %}
{% endset %}
{% if chapter.textAfter %}
	{% set ending = "结尾要能接上后文。" %}
{% endif %}
文风：{{ style }}
{{ rules }}
{{ ending }}
```

- `{% set 名称 = 表达式 %}` 赋值；`{% set a, b = "" %}` 同时给几个名称赋同一个值。
- `{% set 名称 %}…{% endset %}` 把中间渲染出的文字存进变量。这段文字同样按“空白”一节处理并去掉首尾空白，什么都没渲染出来时值就是 `""`。可以借它判断组件有没有输出：`{% set info %}{% include "组件名" %}{% endset %}` 后用 `{% if info %}`。
- 变量名由字母（可以是中文）、数字和下划线组成，不以数字开头；不能用 `novel`、`chapter`、`act`、`instruction`、`inputs`、`terms`、`range`，也不能用 `constructor`、`prototype` 这类 JavaScript 内部名。

作用范围（Nunjucks 原生规则）：

- 在 `if` 里设置的变量，`if` 之后仍可读；条件不成立时变量未定义，输出为空，如上例的 `ending`。
- 一条消息里设置的变量，同一提示词后面的消息可读。在设置之前读取得到空值。
- 组件能读到引用它的模板（include 或 import）在那一行之前设置的变量。
- 组件里设置的变量不会传回引用它的模板，也不会传给其他组件；在那些模板里读取这个名称会报 `unknown_variable`。要从组件取出变量，用 `from … import`。

组件 `字数要求`：

```nunjucks
{% if inputs.目标字数 %}
	{% set wordTarget = inputs.目标字数 ~ " 字左右" %}
{% else %}
	{% set wordTarget = "1500 字左右" %}
{% endif %}
```

引用它的模板：

```nunjucks
{% from "字数要求" import wordTarget %}
篇幅：{{ wordTarget }}。
```

`from` 会单独执行一次组件、丢弃它的输出，只取它在最外层（包括 `if` 里）设置的变量；以下划线开头的变量不会导出。和 include 一样，组件能读到引用方此前设置的变量，不需要写 `with context`；组件里的 `set` 不会覆盖引用方的同名变量。同一个组件既 include 又 import 时会执行两次，含 `random` 时两次结果可能不同。

## 空白

空白由引擎处理，模板写成希望输出的样子即可：

1. 每一行源码开头和结尾的空白都不输出，缩进只给作者看。Markdown 代码块（由三个以上反引号或波浪号围起）和 `raw` 块里的行除外。
2. 含有标签、变量或注释的一行，如果什么都没输出或只输出了空白，整行连同换行一起消失。`set` 行、条件不成立的 `if` 块、没有输出的 include 行、值为空的单独变量行都是这样；条件不成立时，单独一行的 `{% if a %}一句话{% endif %}` 也不留空行。标签外还有文字的行总会保留；不含标签的行由作者决定，空行也照样保留。
3. include 进来的组件输出会去掉首尾空白再插入。组件自身首尾的空行不起作用，组件与前后文的间隔由引用方 include 那一行前后的空行决定。
4. 渲染完后，只含空白的行变成空行，连续的空行合并成一个，每条消息去掉首尾空白。
5. 数据（上下文中的字符串、自定义输入、内容选择的各字段、每个词条块）进入模板时去掉开头的空行和结尾的空白，只有空白的值是 `""`，在 `if` 里为假。值的内部和第一行的缩进不变，之后只受第 4 条影响。

不需要 `{%-`、`-%}`。它们仍按 Nunjucks 原义删除标签旁的空白和换行，会把相邻两行粘在一起。

示例（`Outline` 组件见“完整示例”）：

```nunjucks
<Task>
	续写下一段正文，约 {{ inputs.目标字数 }} 字。
	{% if inputs.启用planning %}
		先在 <Planning> 中写计划。
	{% endif %}
</Task>

{% include "Outline" %}

{% if chapter.textBefore %}
	<PreviousText>
		{{ chapter.textBefore }}
	</PreviousText>
{% endif %}

<Instruction>
	{{ instruction }}
</Instruction>
```

未勾选 `启用planning`，故事摘要和前文都为空时输出：

```text
<Task>
续写下一段正文，约 2000 字。
</Task>

<Instruction>
萧景在城门与白冰儿重逢。
</Instruction>
```

勾选 `启用planning`，故事摘要和前文都有内容时输出：

```text
<Task>
续写下一段正文，约 2000 字。
先在 <Planning> 中写计划。
</Task>

<Outline>
萧景离开宗门，一路南下。
</Outline>

<PreviousText>
城门外风很大。
</PreviousText>

<Instruction>
萧景在城门与白冰儿重逢。
</Instruction>
```

## 错误

校验一次报告所有问题，每条带类型、出错的名称或写法，以及位置（消息或组件，和行号）。校验是静态的，不成立的 `if` 分支同样会检查。单独校验组件时，未定义的变量名不算错误，因为引用它的模板可能会定义；校验入口时会连同它引用的组件一起检查。只要有一个错误，提示词就不渲染、不发送。

| 类型 | 含义 | 通常的改法 |
| --- | --- | --- |
| `syntax` | Nunjucks 无法解析：标签没闭合、引号或括号不配对、块跨了消息 | 看报告的行号；每条消息、每个组件闭合自己的块 |
| `unsupported_syntax` | 用了子集之外的写法 | 按“不能写的”改写 |
| `forbidden_call` | 调用了 `terms`、`range` 以外的东西，包括 `x.trim()` 这类方法调用 | 改用 filter |
| `forbidden_member` | 读取 `constructor`、`__proto__`、`prototype` 等 JavaScript 内部名 | 删掉 |
| `dynamic_member` | 方括号里的键不是字面量，如 `inputs[name]` | 写出名称：`inputs["名称"]` |
| `dynamic_include` | `include` 或 `from` 的组件名不是字符串字面量 | 直接写组件名；按条件选组件时用 `if` 分别 include |
| `unknown_filter` | 不是 Nunjucks 内置的 filter | 换成内置 filter |
| `reserved_name` | `set` 或 `import` 用了 `novel`、`chapter`、`act`、`instruction`、`inputs`、`terms`、`range` | 换个名称 |
| `unknown_variable` | 名称不在“可读的数据”里，当前模板和引用它的模板（直接或经过其他组件）也没有 `set` 或 `import` 它；入口的各条消息算一个模板。只在被 include 的组件里设置的名称也算未定义。不看语句先后和分支 | 改正拼写，或先定义；要用组件里的变量，用 `from … import` |
| `invalid_member` | 字段不存在（`chapter.outlin`、`novel.title`、别名上的 `extra.snipets`），在字符串、布尔值或它们的别名上读字段（`inputs.目标字数.value`），或层级超出表中所列 | 对照“可读的数据”和“输入” |
| `object_needs_field` | `novel`、`chapter`、`act`、`inputs` 单独使用，或内容选择输入及其别名不带字段使用（`{% if extra %}`） | 加字段，如 `inputs.额外信息.all` |
| `missing_include` | `include` 或 `from` 的组件不存在 | 核对名称；新组件和引用它的提示词放在同一个 change-set 里创建 |
| `include_cycle` | 组件直接或间接引用了自己 | 去掉循环引用 |
| `include_depth_exceeded` | 引用嵌套超过 5 层 | 减少层级 |
| `render_error` | 渲染时出错，如 `range` 超过 1,000 个元素 | 只在实际渲染（预览、续写、拼装）时出现；按报告的信息改 |
| `missing_input`（警告） | 入口读取的输入（包括经由它引用的组件读取的）在入口和这些组件上都没有定义，读作 `""`；组件本身不报告 | 改正名称，或在入口上定义这个输入；见“输入”的最后一段 |

## 完整示例

内置预设“预设-通用续写”的简化版。完整内容用 `export_prompt` 以 `source: "builtin"` 导出。

入口 `示例-续写`，类别 `chapter_continuation`。输入：内容选择 `额外信息`；自定义 `目标字数`（单选下拉，选项 1000、2000、3000，默认 2000）；checkbox `启用planning`（默认勾选）。

消息 0，system：

```nunjucks
<Role>
	你是小说写作助手，续写正文，输出语言为 {{ novel.language }}。
</Role>

<ResponseGuidance>
	严格执行 <Instruction> 中的要求，篇幅接近 {{ inputs.目标字数 }} 字。
	{% if chapter.textAfter %}
		写到能自然接上 <FollowingText> 为止。
	{% endif %}
	{% if inputs.启用planning %}
		先在 <Planning></Planning> 中写计划，再写正文。
	{% endif %}
	正文写在 <Content></Content> 中，不用 Markdown。
</ResponseGuidance>
```

消息 1，user：

```nunjucks
{% include "TermKnowledge" %}

{% include "Outline" %}

{% include "DetailedOutline" %}

{% if inputs.额外信息.manuscript %}
	<AdditionalInfo>
		{{ inputs.额外信息.manuscript }}
	</AdditionalInfo>
{% endif %}

{% if chapter.textBefore %}
	<PreviousText>
		{{ chapter.textBefore }}
	</PreviousText>
{% endif %}

{% if chapter.textAfter %}
	<FollowingText>
		{{ chapter.textAfter }}
	</FollowingText>
{% endif %}

<Instruction>
	{{ instruction }}
</Instruction>
```

组件 `TermKnowledge`：

```nunjucks
{% set extra = inputs.额外信息 %}
{% set knowledge = terms(instruction, extra, act.outline, chapter.outline, extra.actOutlines, extra.chapterOutlines) %}
{% if knowledge %}
	<TermKnowledge>
		{{ knowledge }}
	</TermKnowledge>
{% endif %}
```

组件 `Outline`：

```nunjucks
{% if novel.storySoFar %}
	<Outline>
		{{ novel.storySoFar }}
	</Outline>
{% endif %}
```

组件 `DetailedOutline`：

```nunjucks
{% set extra = inputs.额外信息 %}
{% if act.outline or extra.actOutlines %}
	<ActOutline>
		{{ act.outline }}
		{{ extra.actOutlines }}
	</ActOutline>
{% endif %}

{% if chapter.outline or extra.chapterOutlines %}
	<ChapterOutline>
		{{ chapter.outline }}
		{{ extra.chapterOutlines }}
	</ChapterOutline>
{% endif %}
```

- 组件读取的 `额外信息` 定义在入口上，组件不必重复定义。
- include 各占一行、之间空一行：组件没有输出时那一行消失，有输出时与前后内容隔一个空行。
- `TermKnowledge` 把所有来源放进一次 `terms()`：`extra` 取作者选的词条，其余字符串按提及检测。
- `DetailedOutline` 里为空的 `{{ act.outline }}` 这类行会自动消失，不用再包一层 `if`。
