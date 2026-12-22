'use client'

import { useLocale } from 'next-intl'

import type { StarlightInputId, StarlightSectionKey } from '@/plugins/starlight-preset/constants'

type HelpLine = { k: string; v: string }

const HELP_TOPICS_ZH: Record<StarlightInputId, readonly HelpLine[]> = {
    sl_persona: [
        { k: '本组功能', v: '可选的写作搭档语气，默认关闭；不开也能正常写故事，其余功能照常生效。' },
        { k: '使用规则', v: '单选且可关闭（再点一次即可关闭）；全部关闭时由纯净默认助手承接。' },
    ],
    sl_input_mode: [
        { k: '本组功能', v: '决定模型如何处理本次续写指令：演绎展开把指令/细纲展开写进正文，直接承接则把指令视作已发生直接往下写。' },
        { k: '使用规则', v: '单选且可关闭；小说续写场景默认推荐「演绎展开」。' },
    ],
    sl_cot_pre: [
        { k: '本组功能', v: '针对性约束常见生成偏差：防谄媚读心、群像演绎、同人设定校准。' },
        { k: '使用规则', v: '支持多选或全部关闭；即使关闭「主思考」，本组仍独立生效。' },
    ],
    sl_cot_main: [
        { k: '本组功能', v: '控制落笔前的构思深度与方式（故事模式版本）：轻量推演、深度推演、多轮复审、角色代入推演。' },
        { k: '显示开关', v: '单选且可关闭；仅控制推理方式，是否在正文前输出 <Planning> 草稿由下方「输出思考面板」单独控制。' },
    ],
    sl_output_planning: [
        { k: '本组功能', v: '开启后在正文前输出 <Planning> 构思草稿，正文包裹在 <Content> 中，ONW 续写面板与技能会自动分离两者。' },
        { k: '使用规则', v: '与「主思考」互相独立，不随功能方案切换。' },
    ],
    sl_pov: [
        { k: '本组功能', v: '设定正文默认采用的人称视角，以及叙述可覆盖的见闻与心理范围。' },
        { k: '使用规则', v: '单选且可关闭；视角人物默认随主角或当前视角人物自然切换。' },
    ],
    sl_style: [
        { k: '本组功能', v: '决定正文的语言质感、句式节奏、表达审美与对白风格，涵盖 12 款日常、网文、文学与成人向文风。' },
        { k: '适用范围', v: '单选且可关闭；仅调整文字表达方式，不改变原有世界观与人物设定。' },
    ],
    sl_pace: [
        { k: '本组功能', v: '控制本轮剧情的时间流速与事件推进速度，决定细写当前片刻或略过过渡直入下一节点。' },
        { k: '搭配说明', v: '单选且可关闭；可与下方「篇幅」分别独立配置。' },
    ],
    sl_length: [
        { k: '本组功能', v: '设定单次续写的正文参考字数区间（适中 800-1200 / 较长 1200-1800 / 长章 1800-2500），也支持输入任意自定义字数。' },
        { k: '收束规则', v: '档位与自定义字数二选一；到达自然停笔节点时按规则收束，不硬凑字数。' },
    ],
    sl_writing_spec: [
        { k: '本组功能', v: '设定时代用词一致性、对白引号与分段规范，以及对套话和复述的限制程度。' },
        { k: '使用说明', v: '单选且可关闭；「标准」执行完整约束，「宽松」放开句式与修辞限制。' },
    ],
    sl_focus: [
        { k: '本组功能', v: '设定本轮正文的主要描写重心（均衡、对话、动作、外貌、心理或环境）。' },
        { k: '与描写增强区别', v: '单选且可关闭；本组决定整段主笔墨分配，局部补充细节由下方「描写增强」控制。' },
    ],
    sl_desc_addon: [
        { k: '本组功能', v: '在现有文风与描写侧重之上叠加局部细节要求，仅在贴合当前场景的片段触发。' },
        { k: '使用规则', v: '支持多选或全部关闭；同时开启过多会增加描写密度。' },
    ],
    sl_nsfw_bias: [
        { k: '本组功能', v: '决定写 NSFW 场景时笔墨优先落在哪类细节上：中性向均衡，男性向偏外显张力，女性向偏切肤体感与心绪。' },
        { k: '设定优先', v: '单选且可关闭；只调整描写重心，不预设主被动关系。' },
    ],
    sl_nsfw_addon: [
        { k: '本组功能', v: '给 NSFW 场景增添表现效果：漫画式拟声词、夸张生理反应、非写实演绎。' },
        { k: '独立生效', v: '支持多选或全部关闭；即使关闭上方「NSFW倾向」，已勾选条目仍照常生效。' },
    ],
    sl_plot_tendency: [
        { k: '本组功能', v: '为剧情附加额外的故事走向倾向（自我攻略、全员迪化、修罗场、戏剧性巧合、沙雕喜剧）。' },
        { k: '使用规则', v: '支持多选或全部关闭；仍保留各角色原有身份与性格。' },
    ],
    sl_personality_tendency: [
        { k: '本组功能', v: '为在场角色叠加共有的相处性格倾向（全员无邪、全员病娇、全员傲娇）。' },
        { k: '组合提醒', v: '支持多选或全部关闭；方向相反的倾向同时开启会互相抵消。' },
    ],
    sl_nsfw_settings: [
        { k: '本组功能', v: '收纳偏成人向的世界观与体质设定，作为故事前提持续成立，仅在相关人物或气氛触及时自然体现。' },
        { k: '生效方式', v: '支持多选或全部关闭；在无关日常场景不强求显露，仍保留各角色原有性格差异。' },
    ],
}

const HELP_TOPICS_EN: Record<StarlightInputId, readonly HelpLine[]> = {
    sl_persona: [
        { k: 'Purpose', v: 'Optional writing-partner tone. Off by default; turning it off uses a neutral assistant.' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_input_mode: [
        { k: 'Purpose', v: 'Controls how <Instruction> is handled: expand beats into opening prose, or treat them as already happened.' },
        { k: 'Rule', v: 'Single-select; "演绎展开" is recommended for novel continuation.' },
    ],
    sl_cot_pre: [
        { k: 'Purpose', v: 'Pre-thinking guards against common AI flaws (fanfic canon drift, mind-reading/sycophancy, ensemble scenes).' },
        { k: 'Rule', v: 'Multi-select; works even if Main Thinking is off.' },
    ],
    sl_cot_main: [
        { k: 'Purpose', v: 'Story-mode pre-writing reasoning depth: Light, Heavy, Multi-pass Review, or Role Immersion.' },
        { k: 'Rule', v: 'Single-select; independent from whether <Planning> is printed.' },
    ],
    sl_output_planning: [
        { k: 'Purpose', v: 'Outputs <Planning> before <Content> so ONW continuation panels and skills split planning from prose cleanly.' },
        { k: 'Rule', v: 'Independent from feature profiles.' },
    ],
    sl_pov: [
        { k: 'Purpose', v: 'Default narrative perspective and knowledge scope.' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_style: [
        { k: 'Purpose', v: '12 curated prose styles covering everyday fiction, light novel, web fiction, classical, and adult genres.' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_pace: [
        { k: 'Purpose', v: 'Controls story time flow and scene progression speed, independent of target word count.' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_length: [
        { k: 'Purpose', v: 'Reference length tier (800–1200 / 1200–1800 / 1800–2500 chars) or custom target length.' },
        { k: 'Rule', v: 'Pick a tier or enter a custom value; stops at natural narrative beats.' },
    ],
    sl_writing_spec: [
        { k: 'Purpose', v: 'Era-consistent wording, dialogue punctuation, paragraphing, and cliché restraint.' },
        { k: 'Rule', v: 'Single-select; Standard enforces full rules, Relaxed loosens syntax/rhetoric rules.' },
    ],
    sl_focus: [
        { k: 'Purpose', v: 'Primary focus of the passage (balanced, dialogue, action, appearance, psychology, or environment).' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_desc_addon: [
        { k: 'Purpose', v: 'Targeted local detail enhancers applied only where relevant to the scene.' },
        { k: 'Rule', v: 'Multi-select; all off by default.' },
    ],
    sl_nsfw_bias: [
        { k: 'Purpose', v: 'Descriptive emphasis in NSFW scenes without forcing fixed roles.' },
        { k: 'Rule', v: 'Single-select, click again to turn off.' },
    ],
    sl_nsfw_addon: [
        { k: 'Purpose', v: 'Stylistic NSFW enhancers (manga SFX, heightened physical reactions, non-realistic stamina).' },
        { k: 'Rule', v: 'Multi-select; works even if NSFW Bias is off.' },
    ],
    sl_plot_tendency: [
        { k: 'Purpose', v: 'Optional story-wide plot tropes layered on top of existing character traits.' },
        { k: 'Rule', v: 'Multi-select; all off by default.' },
    ],
    sl_personality_tendency: [
        { k: 'Purpose', v: 'Shared character interaction tendencies (innocent, yandere, tsundere).' },
        { k: 'Rule', v: 'Multi-select; conflicting tendencies cancel each other.' },
    ],
    sl_nsfw_settings: [
        { k: 'Purpose', v: 'Persistent adult world/body premises that surface naturally when relevant.' },
        { k: 'Rule', v: 'Multi-select; all off by default.' },
    ],
}

const TEXT = {
    zh: {
        title: '星光预设',
        subtitle: '修改星光提示词默认选项',
        openAria: '打开星光预设面板',
        closeAria: '关闭星光预设面板',
        hideFab: '隐藏悬浮球',
        hideFabHint: '可在写作区「格式」菜单中重新打开',
        showFab: '显示悬浮球',
        formatMenuTitle: '星光预设悬浮窗',
        formatMenuOpen: '打开面板',
        loading: '正在读取星光预设配置…',
        retry: '重试',
        installTitle: '一键安装星光预设套件',
        installDesc: '将自动导入以下内容到你的个人库，导入后可直接在悬浮窗里切换文风、视角、篇幅与 9 套功能方案：',
        installItemPrompt: '提示词：预设-星光续写（故事模式 · 12 款文风与完整可调模块）',
        installItemDirect: 'Skill：星光-Agent直写（无需绑外部模型，Agent 直接按星光写正文）',
        installItemModel: 'Skill：星光-模型写作（将星光提示词交给绑定的外部写作模型生成）',
        installSetDefault: '同时将「预设-星光续写」设为默认章节续写提示词',
        installBtn: '一键安装',
        installing: '正在安装…',
        missingSkillsNotice: '检测到星光写作 Skill 尚未全部安装',
        installMissingSkills: '一键补装 Skills',
        updateNotice: (rev: number) => `发现星光预设新版（v${rev}），可保留当前默认选项原地更新`,
        updateBtn: '更新模板',
        defaultPromptBadge: '默认续写',
        setAsDefault: '设为默认',
        settingDefault: '设置中…',
        profilesLabel: '功能方案',
        saveProfileBtn: '存为方案',
        saveProfilePlaceholder: '输入方案名（如：古风长章）',
        save: '保存',
        cancel: '取消',
        deleteProfileAria: '删除自定义方案',
        sections: {
            core: '核心与思考',
            narrative: '叙事要求',
            additional: '附加设定',
        } as Record<StarlightSectionKey, string>,
        ruleSingleOptional: '单选 · 可关',
        ruleMulti: '多选',
        ruleToggle: '开关',
        customLengthLabel: '自定义字数',
        customLengthPlaceholder: '如 2200字（填入即覆盖档位）',
        clearCustomLength: '清除',
        activeCount: (n: number) => `已开 ${n} 项`,
        noneSelected: '未开启',
        saving: '保存默认选项中…',
        saved: '已保存默认选项，续写与技能实时生效',
        saveError: '保存失败',
        resetDefaults: '恢复出厂默认',
        confirmReset: '确认重置？',
        aboutTitle: '关于星光预设',
        aboutLine1: '改编自 NoahFoya 的 ST-PresetAssistant（星光预设）v1.8.0，已获原作者授权作为 OpenNovelWriter 官方示例插件发布。',
        aboutLine2: '原预设提示词模块、方案配置与说明文案遵循 CC BY-NC-ND 4.0 协议（署名-非商业性使用-禁止演绎）。',
        aboutRepo: '原项目 GitHub 仓库',
        skillsStatus: '配套 Skills',
        skillReady: '已安装',
        skillDisabled: '已停用',
        skillMissing: '未安装',
        helpTopics: HELP_TOPICS_ZH,
    },
    en: {
        title: 'Starlight Preset',
        subtitle: 'Configure Starlight prompt defaults',
        openAria: 'Open Starlight preset panel',
        closeAria: 'Close Starlight preset panel',
        hideFab: 'Hide floating button',
        hideFabHint: 'Re-enable anytime from the Write Format menu',
        showFab: 'Show floating button',
        formatMenuTitle: 'Starlight Preset Panel',
        formatMenuOpen: 'Open panel',
        loading: 'Loading Starlight preset…',
        retry: 'Retry',
        installTitle: 'Install Starlight Preset Kit',
        installDesc: 'Imports the Starlight prompt and two writing skills into your library so you can switch styles, presets, and defaults right from this panel:',
        installItemPrompt: 'Prompt: 预设-星光续写 (Story mode · 12 styles & modular controls)',
        installItemDirect: 'Skill: 星光-Agent直写 (Agent writes prose directly without external model setup)',
        installItemModel: 'Skill: 星光-模型写作 (Assembles Starlight prompt for your bound writing model)',
        installSetDefault: 'Set 预设-星光续写 as default chapter continuation prompt',
        installBtn: 'Install Kit',
        installing: 'Installing…',
        missingSkillsNotice: 'Some Starlight writing skills are not installed yet',
        installMissingSkills: 'Install Skills',
        updateNotice: (rev: number) => `Starlight preset update (v${rev}) available — keeps your defaults`,
        updateBtn: 'Update',
        defaultPromptBadge: 'Default',
        setAsDefault: 'Set default',
        settingDefault: 'Setting…',
        profilesLabel: 'Feature Profiles',
        saveProfileBtn: 'Save Profile',
        saveProfilePlaceholder: 'Profile name (e.g. Classical Long)',
        save: 'Save',
        cancel: 'Cancel',
        deleteProfileAria: 'Delete custom profile',
        sections: {
            core: 'Core & Thinking',
            narrative: 'Narrative Rules',
            additional: 'Additional Settings',
        } as Record<StarlightSectionKey, string>,
        ruleSingleOptional: 'Single · Optional',
        ruleMulti: 'Multi',
        ruleToggle: 'Toggle',
        customLengthLabel: 'Custom length',
        customLengthPlaceholder: 'e.g. 2200字 (overrides tier)',
        clearCustomLength: 'Clear',
        activeCount: (n: number) => `${n} active`,
        noneSelected: 'Off',
        saving: 'Saving defaults…',
        saved: 'Defaults saved — live for panels & skills',
        saveError: 'Save failed',
        resetDefaults: 'Factory Reset',
        confirmReset: 'Confirm reset?',
        aboutTitle: 'About Starlight Preset',
        aboutLine1: 'Adapted from ST-PresetAssistant v1.8.0 by NoahFoya with the original author’s permission as an OpenNovelWriter example plugin.',
        aboutLine2: 'Original prompt modules, profiles, and descriptions remain under CC BY-NC-ND 4.0 (Attribution-NonCommercial-NoDerivatives).',
        aboutRepo: 'Original GitHub Repository',
        skillsStatus: 'Companion Skills',
        skillReady: 'Installed',
        skillDisabled: 'Disabled',
        skillMissing: 'Not installed',
        helpTopics: HELP_TOPICS_EN,
    },
}

export function useStarlightText() {
    return useLocale().startsWith('zh') ? TEXT.zh : TEXT.en
}
