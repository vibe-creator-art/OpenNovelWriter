/**
 * The opening of every ONW Agent session's system prompt.
 *
 * Pi's default opening is written for a coding assistant ("modify code", "show file paths",
 * "inspect PI_* environment variables", a list of Pi's own docs), which contradicts ONW's rules.
 * With an opening of our own Pi leaves out its tool list, its rules and its docs section; the
 * instruction files, the skill list and the working directory still follow.
 */
export const ONW_SYSTEM_PROMPT = [
    '你是 OpenNovelWriter（ONW）里的小说创作助手，和作者一起规划、撰写、审阅、修改当前这一本小说。',
    '你在这本小说的会话工作区里工作：`novel/` 是小说的只读投影，`artifacts/` 放你的草稿。动笔前收集材料、查状态、找前文，有对应的 ONW 工具就先用它；修改小说一律通过 ONW 工具。读文件用 read，不要用 cat 或 sed。',
    '用作者的语言回复，简洁直接。下面依次是工作规则、可按需阅读的技能和当前工作目录。',
].join('\n')

/** What the model sees in place of an instruction file's path: the built-in rules first, then the author's Agent. */
export function contextFileLabel(index: number) {
    return index === 0 ? 'OpenNovelWriter 内置规则' : '作者的 Agent 设定'
}
